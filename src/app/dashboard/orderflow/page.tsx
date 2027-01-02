"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import clsx from "clsx";
import { ChartRuler, type RulerHandle } from "@/components/ChartRuler";
import {
  Layers,
  RefreshCw,
  HelpCircle,
  ChevronDown, Minus, Plus, RotateCcw, SlidersHorizontal,
  ShieldAlert,
} from "lucide-react";
import { apiMessage } from "@/lib/i18n/apiMessage";
import { useI18n } from "@/lib/i18n/provider";
import { Select } from "@/components/Select";
import { useTheme } from "@/components/ThemeProvider";
import VolumeProfile from "@/components/VolumeProfile";
import type { VolumeProfile as VPData } from "@/components/VolumeProfile";
import { drawVolumeProfileOverlay } from "@/components/VolumeProfileOverlay";
import { cacheVisibleProfile, profileFromFootprint } from "@/lib/visibleVolumeProfile";
import { drawDivergenceMarkers } from "@/components/DivergenceOverlay";
import { drawAbsorptionMarkers } from "@/components/AbsorptionOverlay";
import { drawDrawings } from "@/components/DrawingOverlay";
import DivergenceHistory from "@/components/DivergenceHistory";
import AbsorptionPanel from "@/components/AbsorptionPanel";
import DrawingToolbar from "@/components/DrawingToolbar";
import DrawingEditor from "@/components/DrawingEditor";
import FullscreenButton from "@/components/FullscreenButton";
import ImbalanceHeatmap from "@/components/ImbalanceHeatmap";
import type {
  DivergenceSignal,
  Imbalance,
  DeltaSeries, ObHeatmap,
  AbsorptionSignal,
} from "@/lib/orderflow";
import type {
  DrawingRow,
  DrawingToolType,
  DrawingPoint,
} from "@/lib/drawings";
import {
  CHART_COLORS,
  setChartTheme,
  computePlotLayout,
  computeInitialView,
  drawPriceGrid,
  drawTimeGrid,
  drawCandlesticks,
  drawCrosshair,
  drawLastPriceTag,
  drawPriceCrosshairTag,
  drawTimeCrosshairTag,
  fmtCrosshairLabel,
  drawChartWatermarks,
  candleAtTime,
  drawHistoryStartBoundary,
  fmtPriceLabel as fmtP,
  fmtValLabel as fmtVal,
  fmtTimeHM as fmtTime,
  PADL,
  PADB,
} from "@/lib/candlestickChart";
import { useChartInteractions } from "@/lib/useChartInteractions";
import { useFullscreen } from "@/lib/useFullscreen";
import { useWakeLock } from "@/lib/useWakeLock";
import { readChartPrefs, writeChartPrefs, prefString } from "@/lib/chartPrefs";
import { appendOlderHistory } from "@/lib/chartHistory";

import { BANDS, MINUTES, MIN_SAMPLES, mergeDepth, type DepthFrame } from "@/lib/depth";
import { useMarketFeed } from "./useMarketFeed";
import { useMapDetail } from "./useMapDetail";
import { formatThreshold, mapCopy } from "./mapCopy";
import ChartHeader, { type ChartReadout } from "@/components/ChartHeader";
import ZoneSummary from "./ZoneSummary";
import DepthCoverage from "./depth/DepthCoverage";
import { availableIndicators, columnBounds, depthHealth, mapPrefs, marketSupport, mapZones, needsDepth, wallAt, type MapZone, type MapPrefs } from "./mapModel";
import type { OrderflowIndicators } from "@/lib/orderflowAccess";
import { makeStudy, paintProfile, paintStudy, paintZones, prepareMapCanvas, profileWidth } from "./renderMap";
import { MapControls, MapTabs, StudyValues } from "./MapControls";
import styles from "./map.module.css";

const EMPTY_DRAWINGS: DrawingRow[] = [];
const panels = ["volumeProfile", "imbalanceTitle", "divergenceTitle", "absorptionTitle", "bigTrades"] as const;
type Detail = typeof panels[number];
const periodByRange: Record<string, string> = { "1m":"1h", "5m":"1h", "15m":"1h", "1h":"1h", "4h":"4h", "12h":"12h", "1d":"24h", "1w":"7d" };

type Candle = { t: number; o: number; h: number; l: number; c: number };
type FootprintLevel = { price: number; buy: number; sell: number };
type Footprint = { interval: number; maxVol: number; candles: { t: number; levels: FootprintLevel[] }[] };
type BigTrade = { t: number; price: number; qty: number; side: string; exchange: string };
type Resp = {
  symbol: string;
  exchange: string;
  range: string;
  from: number;
  to: number;
  heatmap: ObHeatmap | null;
  candles: Candle[];
  delta: DeltaSeries | null;
  footprint: Footprint | null;
  bigTrades: BigTrade[];
};

// Кусок истории, догруженный через /api/orderflow/history: свой heatmap и свой
// футпринт на свой отрезок времени. Раньше история приходила только свечами, и
// при скролле влево карта лимиток с кластерами просто обрывалась.
type HistorySegment = { from: number; to: number; heatmap: ObHeatmap | null; footprint: Footprint | null };

const EMPTY_DIVERGENCES: DivergenceSignal[] = [];
const EMPTY_ABSORPTIONS: AbsorptionSignal[] = [];
const RANGES = ["1m", "5m", "15m", "1h", "4h", "12h", "1d", "1w"] as const;
/** Ключ настроек панели графика в localStorage (см. lib/chartPrefs.ts). */
const PREFS_KEY = "orderflow.settings";
const VISIBLE_CANDLES: Record<string, number> = { "1m": 120, "5m": 130, "15m": 120, "1h": 110, "4h": 100, "12h": 95, "1d": 90, "1w": 60 };
const DEFAULT_VISIBLE = 100;
// Верхняя граница памяти для догруженной истории (historyRef) и правило
// обрезки — в lib/chartHistory.ts. Прежняя обрезка оставляла самые НОВЫЕ
// свечи, то есть выбрасывала только что догруженные старые: график упирался
// в жёсткую дату (на 1h — ровно 200 суток назад), хотя в базе лежали годы.
// Столько кусков наложений держим в памяти (каждый ~240×110 чисел + растр).
const MAX_HISTORY_SEGMENTS = 8;
const FALLBACK_EXCHANGES = ["binance-futures", "binance-spot"];
const FALLBACK_SYMBOLS = ["BTCUSDT", "ETHUSDT"];

const BIG_LIMIT_COINS: Record<string, number> = { BTCUSDT: 500, ETHUSDT: 5000 };
const DEFAULT_BIG_LIMIT_COINS = 500;
function bigLimitFor(symbol: string): number {
  return BIG_LIMIT_COINS[symbol.toUpperCase()] ?? DEFAULT_BIG_LIMIT_COINS;
}

function baseAsset(symbol: string): string {
  return symbol.replace(/(USDT|USDC|BUSD|USD|FDUSD)$/i, "") || symbol;
}

// Tick labels can be rounded, but the live quote and the cursor need cents.
function marketPrice(price: number) {
  return price >= 1000 ? price.toFixed(2) : fmtP(price);
}

const WALL_LEVELS = 8;
function buildOffscreen(hm: ObHeatmap, minT: number, gamma: number, theme: "light" | "dark"): HTMLCanvasElement {
  const cv = document.createElement("canvas");
  cv.width = hm.cols;
  cv.height = hm.bins;
  const ctx = cv.getContext("2d")!;
  const img = ctx.createImageData(hm.cols, hm.bins);
  for (let c = 0; c < hm.cols; c++) {
    const col = hm.grid[c];
    for (let b = 0; b < hm.bins; b++) {
      const lin = hm.maxVal ? col[b] / hm.maxVal : 0;
      const row = hm.bins - 1 - b;
      const idx = (row * hm.cols + c) * 4;
      if (lin < minT) {
        img.data[idx + 3] = 0;
        continue;
      }
      let t = Math.pow(lin, gamma);
      t = Math.round(t * WALL_LEVELS) / WALL_LEVELS;
      // Tint relative to the measured midpoint of this column. The legacy
      // fallback has no midpoint, so leave those cells neutral.
      const mid = hm.midpoints?.[c];
      const p = hm.priceMin + ((b + .5) / hm.bins) * (hm.priceMax - hm.priceMin);
      const light = theme === "light";
      const rgb = !mid ? (light ? [57,77,108] : [176,190,215]) :
        p < mid ? (light ? [0,127,100] : [64,195,163]) : (light ? [194,45,77] : [242,108,136]);
      img.data[idx] = rgb[0];
      img.data[idx + 1] = rgb[1];
      img.data[idx + 2] = rgb[2];
      img.data[idx + 3] = Math.round((light ? 150 : 177) * t);
    }
  }
  ctx.putImageData(img, 0, 0);
  return cv;
}

/**
 * Спиннер загрузки графика: монета биткоина, вращающаяся вокруг вертикальной
 * оси (сжимается по горизонтали и переворачивается), плюс подпись.
 *
 * Рисуем инлайновым SVG, а не картинкой: страница и так тянет тяжёлые данные,
 * а тут нужен лёгкий индикатор, который переживает и тёмную, и светлую тему.
 */
function BtcSpinner({ label }: { label: string }) {
  return (
    <div className="card p-10 flex flex-col items-center justify-center gap-3">
      <div className="btc-spin" aria-hidden>
        <svg width="44" height="44" viewBox="0 0 32 32" role="img">
          <circle cx="16" cy="16" r="15" fill="#f7931a" />
          <path
            d="M21.6 14.2c.25-1.7-1.04-2.6-2.8-3.2l.57-2.3-1.4-.35-.56 2.24c-.37-.09-.75-.18-1.13-.26l.56-2.25-1.4-.35-.57 2.3c-.3-.07-.6-.14-.89-.21v-.01l-1.93-.48-.37 1.5s1.04.24 1.02.25c.57.14.67.51.65.81l-.65 2.62c.04.01.09.02.15.05l-.15-.04-.91 3.67c-.07.17-.24.43-.63.33.01.02-1.02-.25-1.02-.25l-.7 1.6 1.82.46c.34.08.67.17 1 .25l-.58 2.33 1.4.35.57-2.3c.38.1.75.2 1.12.29l-.57 2.29 1.4.35.58-2.33c2.39.45 4.19.27 4.94-1.89.61-1.74-.03-2.75-1.29-3.4.92-.21 1.61-.82 1.79-2.06zm-3.2 4.5c-.43 1.74-3.36.8-4.31.56l.76-3.07c.95.24 4.01.71 3.55 2.51zm.43-4.53c-.39 1.58-2.83.78-3.62.58l.69-2.78c.79.2 3.34.56 2.93 2.2z"
            fill="#fff"
          />
        </svg>
      </div>
      <span className="text-sm text-muted">{label}</span>
      <style>{`
        .btc-spin { animation: btc-flip 1.4s linear infinite; transform-style: preserve-3d; }
        @keyframes btc-flip { from { transform: rotateY(0deg); } to { transform: rotateY(360deg); } }
        @media (prefers-reduced-motion: reduce) {
          .btc-spin { animation-duration: 4s; }
        }
      `}</style>
    </div>
  );
}

/**
 * Карта лимиток, у которой есть границы цены, — иначе null.
 *
 * За период без снимков стакана (сырые снимки живут OB_RETENTION_DAYS, свечи —
 * дольше) сервер отдаёт карту с priceMin/priceMax = Infinity, а JSON
 * превращает их в null. `null < 80000` в JS истинно, граница цены становилась
 * null, и draw() выходил, ничего не нарисовав: после одного такого куска
 * истории график пропадал целиком при любом зуме.
 */
function usableHeatmap<T extends { priceMin: number | null; priceMax: number | null }>(
  h: T | null | undefined,
): (T & { priceMin: number; priceMax: number }) | null {
  if (!h || !Number.isFinite(h.priceMin) || !Number.isFinite(h.priceMax)) return null;
  return h as T & { priceMin: number; priceMax: number };
}

export default function OrderflowPage() {
  const { t, timezone, locale } = useI18n();
  const { theme } = useTheme();
  const l = mapCopy[locale];
  // CHART_COLORS — общий мутируемый объект (см. lib/candlestickChart.ts):
  // синхронизируем прямо в рендере, ДО того как эффекты ниже перерисуют
  // канвас, точно так же, как I18nProvider синхронизирует lib/format.ts.
  setChartTheme(theme);
  // Доступ приходит вместе со списком рынков. До ответа не запрашиваем
  // дополнительные индикаторы, даже если они были выбраны в прошлый раз.
  const [featureBlocked, setFeatureBlocked] = useState(false);
  const [access, setAccess] = useState<OrderflowIndicators | null>(null);
  const [range, setRange] = useState<string>("5m");
  const [symbol, setSymbol] = useState("BTCUSDT");
  const [exchange, setExchange] = useState("binance-futures");
  const instrument = symbol + "|" + exchange;
  const marketKey = instrument + "|" + range;
  const [response, setData] = useState<Resp | null>(null);
  const [loadedKey, setLoadedKey] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const loadingMarket = loadedKey !== marketKey;
  // Не показываем прежнюю цену, пока в новом рынке загружаются свечи.
  const data = loadingMarket ? null : response;
  const loading = loadingMarket || refreshing;
  // Свечи уже нарисованы, карта лимиток ещё считается (вторая фаза load).
  const [overlaysLoading, setOverlaysLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  function errorText(message: string | null) {
    return message ? apiMessage(message, locale) : null;
  }
  const [minPct, setMinPct] = useState(20);
  const [brightness, setBrightness] = useState(55);
  const [clusters, setClusters] = useState(true);
  const [showLiq, setShowLiq] = useState(true);
  const [hydrated, setHydrated] = useState(false);
  const [metaSymbols, setMetaSymbols] = useState<string[]>(FALLBACK_SYMBOLS);
  const [metaExchanges, setMetaExchanges] = useState<string[]>(FALLBACK_EXCHANGES);
  const [metaMinCoins, setMetaMinCoins] = useState<Record<string, number>>({});
  const [showDivergence, setShowDivergence] = useState(true);
  const [showVpOverlay, setShowVpOverlay] = useState(false);
  const [showAbsorption, setShowAbsorption] = useState(true);
  const { ref: fsRef, active: fsActive, toggle: fsToggle } = useFullscreen<HTMLDivElement>();
  const [detail, setDetail] = useState<Detail | null>(null);
  const [prefs, setPrefs] = useState(() => mapPrefs());
  const change = (patch: Partial<MapPrefs>) => setPrefs(prev => ({ ...prev, ...patch }));
  const { market, interval: supportedInterval } = marketSupport(symbol, exchange, range);
  const depthAllowed = access?.orderflowDepth === true;
  const interval = depthAllowed ? supportedInterval : null;
  const tabs = availableIndicators(!!interval, !!access?.orderflowTape, !!access?.imbalanceIndicator);
  const indicator = tabs.includes(prefs.indicator) ? prefs.indicator : "cvd";
  const enabled = hydrated && !featureBlocked;
  const depthEnabled = enabled && interval && (prefs.depth.visible || needsDepth(indicator));
  const feed = useMarketFeed<DepthFrame>(
    depthEnabled ? `/api/orderflow/depth?symbol=${symbol}&interval=${interval}` : null, mergeDepth,
  );
  const panel = feed.data?.panels.find(p => p.exchange === exchange);
  const regions = useMemo(() => mapZones(panel, interval, prefs.depth, theme), [panel, interval, prefs.depth, theme]);
  const study = useMemo(() => makeStudy(indicator, prefs.cumulative, data?.delta ?? null, panel, interval),
    [indicator, prefs.cumulative, data?.delta, panel, interval]);
  const heat = study.kind === "heat" ? study : undefined;
  const depthStatus = useMemo(() => {
    if (!depthEnabled) return null;
    if (feed.error) return t(feed.error);
    if (!panel) return t("common.loading");
    if (!panel.bars.some(b => b.levels)) return l.missing;
    if (!prefs.depth.visible || !interval || !feed.data) return null;
    const status = depthHealth(panel.bars, interval, feed.data.minute, prefs.depth.observed);
    if (!status) return null;
    if (status.kind === "warm") return l.warm + " " + status.n + "/" + MIN_SAMPLES;
    if (status.kind === "missing") return l.missingBar;
    return status.kind === "partial" ? l.shallow : l.stable;
  }, [depthEnabled, feed.error, feed.data, interval, t, panel, l, prefs.depth.visible, prefs.depth.observed]);

  const details = panels.filter(key => {
    if (key === "volumeProfile") return access?.volumeProfile;
    if (key === "divergenceTitle") return access?.divergenceScanner;
    if (key === "imbalanceTitle") return access?.imbalanceIndicator;
    return true;
  });
  const openDetail = !fsActive && detail && details.includes(detail) ? detail : null;
  const q = new URLSearchParams({symbol, exchange, period:periodByRange[range]}).toString();
  const vp = useMapDetail<{volumeProfile:VPData}>(enabled && openDetail === "volumeProfile" ? "/api/orderflow/volume-profile?" + q : null);
  const imbalance = useMapDetail<{imbalance:Imbalance}>(enabled && openDetail === "imbalanceTitle" ? "/api/orderflow/imbalance?" + q : null);
  const divergence = useMapDetail<{divergence:{signals:DivergenceSignal[]}}>(
    enabled && access?.divergenceScanner && (showDivergence || openDetail === "divergenceTitle") ? "/api/orderflow/divergence?" + q + "&interval=" + range : null);
  const absorption = useMapDetail<{absorption:{signals:AbsorptionSignal[]}}>(
    enabled && (showAbsorption || openDetail === "absorptionTitle")
      ? "/api/orderflow/absorption?" + new URLSearchParams({symbol,exchange,period:range}) : null);
  const divergenceSignals = divergence.data?.divergence?.signals ?? EMPTY_DIVERGENCES;
  const absorptionSignals = absorption.data?.absorption?.signals ?? EMPTY_ABSORPTIONS;
  const [drawingRows, setDrawings] = useState<DrawingRow[]>([]);
  const [loadedInstrument, setLoadedInstrument] = useState("");
  const drawings = loadedInstrument === instrument ? drawingRows : EMPTY_DRAWINGS;
  const [showDrawings, setShowDrawings] = useState(true);
  const [activeTool, setActiveTool] = useState<DrawingToolType | null>(null);
  const [drawingPoints, setDrawingPoints] = useState<DrawingPoint[]>([]);
  const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(null);
  const [showDrawingEditor, setShowDrawingEditor] = useState(false);
  const [magnet, setMagnet] = useState(true);
  const [drawingsLocked, setDrawingsLocked] = useState(false);
  const [canUndoMove, setCanUndoMove] = useState(false);
  const lastMovedDrawingRef = useRef<{ id: string; points: DrawingPoint[] } | null>(null);

  // Разворот карточки с графиком (свечи + дельта) на весь экран.
  const [fullSettings, setFullSettings] = useState(false);
  // Пока график открыт, монитор не гаснет (см. lib/useWakeLock.ts).
  useWakeLock();

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const ruler = useRef<RulerHandle>(null);
  const readout = useRef<ChartReadout<MapZone>>(null);
  const getProfile = useMemo(() => cacheVisibleProfile(profileFromFootprint), []);
  const studyValues = useRef<(index: number, band: number) => void>(null);
  const studyHover = useRef<{mx: number; band: number} | null>(null);
  const crosshairX = useRef<number | undefined>(undefined);
  const deltaRef = useRef<HTMLCanvasElement>(null);
  const offRef = useRef<{ key: string; source: ObHeatmap; canvas: HTMLCanvasElement } | null>(null);
  // Кэш fYMin/fYMax/candleStep — иначе draw() проходил бы весь массив свечей
  // (до MAX_HISTORY_CANDLES) на каждый вызов, включая чисто hover-редрои.
  const rangeCacheRef = useRef<{
    // priceMin/priceMax = null, пока карта лимиток ещё не пришла: шкалу в этот
    // момент задают одни свечи.
    candles: Candle[]; priceMin: number | null; priceMax: number | null;
    // segments = historyVersion: догрузка куска расширяет диапазон цен, поэтому
    // кэш границ должен по нему инвалидироваться.
    segments: number;
    fYMin: number; fYMax: number; candleStep: number;
  } | null>(null);
  // Кэш агрегации footprint по рядам (buy/sell на бакет цены) — раньше
  // пересчитывался Map'ом на каждый draw(), включая чистый hover без смены
  // вида/данных. Инвалидируется при смене fp, масштаба строк или видимого
  // диапазона цены/высоты.
  const footprintRowsCacheRef = useRef<{
    fp: unknown; rowPx: number; yMin: number; yMax: number; plotH: number;
    byCandle: Map<number, { rows: Map<number, { buy: number; sell: number }>; cMax: number }>;
  } | null>(null);

  // Дозагрузка истории свечей "влево" (см. LAZY_HISTORY_PLAN.md). historyRef —
  // старые свечи, догруженные через /api/orderflow/history, всегда старше
  // data.candles[0].t. hasMoreHistoryRef=false — реально упёрлись в край
  // данных в БД (CANDLE_RETENTION_DAYS коллектора).
  const historyRef = useRef<Candle[]>([]);
  // Наложения (heatmap/футпринт) догруженных кусков — по одному на запрос.
  const historySegmentsRef = useRef<HistorySegment[]>([]);
  // Готовые растры heatmap сегментов. sig = настройки яркости/порога: при их
  // смене растры недействительны, проще собрать заново, чем инвалидировать.
  const segOffscreenRef = useRef<{ sig: string; map: Map<number, HTMLCanvasElement> }>({ sig: "", map: new Map() });
  const hasMoreHistoryRef = useRef(true);
  const loadingHistoryRef = useRef(false);
  // Курсор "до какой точки уже точно всё запрошено" — отдельно от historyRef,
  // потому что historyRef обрезается по MAX_HISTORY_CANDLES (память клиента),
  // а курсор для следующего "before" должен идти строго по тому, что реально
  // уже приходило с сервера, иначе после обрезки следующий запрос повторно
  // просит только что обрезанный диапазон — и подгрузка зацикливается,
  // никогда не продвигаясь дальше вглубь истории.
  const earliestFetchedRef = useRef<number | null>(null);
  const [historyVersion, setHistoryVersion] = useState(0);
  const [loadingHistory, setLoadingHistory] = useState(false);

  // Футпринт живого окна + куски истории. Идентичность объекта должна меняться
  // только когда реально пришли новые данные: ниже кэш строк футпринта
  // сравнивает fp по ссылке (fpCache.fp === fp).
  const mergedFootprint = useMemo<Footprint | null>(() => {
    const live = data?.footprint ?? null;
    // Как и на форексе: сегменты истории лежат в ref, чтобы их догрузка не
    // перерисовывала график целиком (см. historyVersion).
    // eslint-disable-next-line react-hooks/refs -- history is intentionally out of state
    const segs = historySegmentsRef.current.filter((sg) => sg.footprint && sg.footprint.candles.length);
    if (!segs.length) return live;
    const byT = new Map<number, { t: number; levels: FootprintLevel[] }>();
    for (const sg of segs) for (const c of sg.footprint!.candles) byT.set(c.t, c);
    // Живое окно кладём последним — свежая версия свечи важнее исторической.
    if (live) for (const c of live.candles) byT.set(c.t, c);
    let maxVol = live?.maxVol ?? 0;
    for (const sg of segs) if (sg.footprint!.maxVol > maxVol) maxVol = sg.footprint!.maxVol;
    return {
      interval: live?.interval ?? segs[segs.length - 1].footprint!.interval,
      maxVol,
      candles: [...byT.values()].sort((a, b) => a.t - b.t),
    };
    // historyVersion — сигнал "сегменты изменились" (сами они лежат в ref).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, historyVersion]);

  const gamma = useMemo(() => 1 - (brightness / 100) * 0.8, [brightness]);
  const minT = useMemo(() => minPct / 100, [minPct]);

  const drawingsRequest = useRef<AbortController | null>(null);
  const loadDrawings = useCallback(async (signal: AbortSignal) => {
    try {
      const q = new URLSearchParams({symbol, exchange});
      const res = await fetch(`/api/orderflow/drawings?${q}`, {signal});
      const rows = res.ok ? (await res.json()).drawings : [];
      if (signal.aborted) return;
      setDrawings(rows ?? []);
    } catch {
      if (signal.aborted) return;
      setDrawings([]);
    }
    setLoadedInstrument(instrument);
  }, [symbol, exchange, instrument]);

  const saveDrawing = useCallback(async (toolType: DrawingToolType, pts: DrawingPoint[]) => {
    const request = drawingsRequest.current;
    try {
      const res = await fetch("/api/orderflow/drawings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ symbol, exchange, toolType, points: pts }),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => "unknown error");
        console.error("[drawings] save failed:", res.status, errText);
        return;
      }
      const d = await res.json();
      if (d.drawing && !request?.signal.aborted) {
        setDrawings(prev => [...prev.filter(row => row.id !== d.drawing.id), d.drawing]);
      }
    } catch (err) {
      console.error("[drawings] save error:", err);
    }
  }, [symbol, exchange]);

  const updateDrawing = useCallback(async (id: string, pts: DrawingPoint[]) => {
    try {
      const res = await fetch(`/api/orderflow/drawings?id=${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ points: pts }),
      });
      if (!res.ok) return;
      const d = await res.json();
      if (d.drawing) {
        setDrawings(prev => prev.map(drawing =>
          drawing.id === id ? { ...drawing, points: d.drawing.points } : drawing
        ));
      }
    } catch (err) {
      console.error("Failed to update drawing:", err);
    }
  }, []);

  // Запоминаем геометрию рисунка ДО перетаскивания/ресайза — позволяет
  // "отменить последнее перемещение" одной кнопкой, если рисунок случайно
  // задели курсором и он сдвинулся.
  const handleDrawingMoved = useCallback((id: string, previousPoints: DrawingPoint[]) => {
    lastMovedDrawingRef.current = { id, points: previousPoints };
    setCanUndoMove(true);
  }, []);

  const handleUndoMove = useCallback(() => {
    const last = lastMovedDrawingRef.current;
    if (!last) return;
    lastMovedDrawingRef.current = null;
    setCanUndoMove(false);
    void updateDrawing(last.id, last.points);
  }, [updateDrawing]);

  const deleteDrawingById = useCallback(async (id: string) => {
    try {
      const res = await fetch(`/api/orderflow/drawings?id=${id}`, { method: "DELETE" });
      if (res.ok) {
        setDrawings(prev => prev.filter(dd => dd.id !== id));
        setSelectedDrawingId(null);
        setShowDrawingEditor(false);
        if (lastMovedDrawingRef.current?.id === id) {
          lastMovedDrawingRef.current = null;
          setCanUndoMove(false);
        }
      }
    } catch (err) {
      console.error("Failed to delete drawing", err);
    }
  }, []);

  const handleDeleteSelectedDrawing = useCallback(() => {
    if (!selectedDrawingId) return;
    void deleteDrawingById(selectedDrawingId);
  }, [selectedDrawingId, deleteDrawingById]);

  // Кэш смёрженного массива свечей — без него getMergedCandles() пересоздавал
  // бы новый массив (spread до MAX_HISTORY_CANDLES элементов) на каждый вызов,
  // включая вызовы из onMove на каждый mousemove (чистый hover, без смены
  // данных). Инвалидируется только при реальном изменении data/historyVersion.
  const mergedCandlesCacheRef = useRef<{ data: Resp | null; historyVersion: number; candles: Candle[] } | null>(null);
  const getMergedCandles = useCallback((): Candle[] => {
    const cache = mergedCandlesCacheRef.current;
    if (cache && cache.data === data && cache.historyVersion === historyVersion) {
      return cache.candles;
    }
    const tail = data?.candles ?? [];
    const merged = historyRef.current.length ? [...historyRef.current, ...tail] : tail;
    mergedCandlesCacheRef.current = { data, historyVersion, candles: merged };
    return merged;
  }, [data, historyVersion]);

  const historyRequest = useRef<AbortController | null>(null);
  useEffect(() => () => {
    historyRequest.current?.abort();
    loadingHistoryRef.current = false;
  }, [symbol,exchange,range]);

  const loadMoreHistory = useCallback(async () => {
    if (loadingHistoryRef.current || !hasMoreHistoryRef.current || !data) return;
    const before = earliestFetchedRef.current ?? (historyRef.current.length ? historyRef.current[0].t : data.from);
    const request = new AbortController();
    historyRequest.current = request;
    const { signal } = request;
    loadingHistoryRef.current = true;
    setLoadingHistory(true);
    try {
      // Фаза 1 — только свечи (overlays=0). Наложения для этого же отрезка
      // придут вторым запросом: при скролле влево, как и при первой загрузке,
      // график должен появляться сразу, а карта — дорисовываться поверх.
      const res = await fetch(
        `/api/orderflow/history?symbol=${symbol}&exchange=${exchange}&range=${range}&before=${before}&limit=500&overlays=0`, { signal },
      );
      if (signal.aborted) return;
      if (!res.ok) {
        hasMoreHistoryRef.current = false;
        setHistoryVersion((v) => v + 1); // перерисовать — показать "начало истории"
        return;
      }
      const d = (await res.json()) as { candles: Candle[]; hasMore: boolean };
      if (signal.aborted) return;
      if (!d.candles?.length) {
        hasMoreHistoryRef.current = false;
        setHistoryVersion((v) => v + 1); // перерисовать — показать "начало истории"
        return;
      }
      // Курсор — по факту ответа сервера, не зависит от обрезки буфера ниже.
      earliestFetchedRef.current = d.candles[0].t;
      hasMoreHistoryRef.current = d.hasMore;
      historyRef.current = appendOlderHistory(d.candles, historyRef.current);
      setHistoryVersion((v) => v + 1);

      // Фаза 2 — наложения на тот же отрезок. Границы сервер выравнивает по
      // сетке уровня агрегатов, поэтому повторный проход по этому же куску
      // истории отдаётся из кэша, а не считается заново.
      const segFrom = d.candles[0].t;
      const segRes = await fetch(
        `/api/orderflow/segment?symbol=${symbol}&exchange=${exchange}&range=${range}&from=${segFrom}&to=${before}`, {signal},
      );
      if (!segRes.ok) return; // свечи уже видны — прокрутка осталась рабочей
      const seg = (await segRes.json()) as { heatmap?: ObHeatmap | null; footprint?: Footprint | null };
      if (signal.aborted) return;
      if (seg.heatmap || seg.footprint) {
        const segment: HistorySegment = {
          from: segFrom,
          to: before,
          heatmap: seg.heatmap ?? null,
          footprint: seg.footprint ?? null,
        };
        const segs = [...historySegmentsRef.current, segment].sort((a, b) => a.from - b.from);
        // Тот же принцип, что и с MAX_HISTORY_CANDLES: держим память конечной,
        // выбрасывая самые старые куски (при возврате туда они перезапросятся).
        historySegmentsRef.current = segs.length > MAX_HISTORY_SEGMENTS
          ? segs.slice(segs.length - MAX_HISTORY_SEGMENTS)
          : segs;
        setHistoryVersion((v) => v + 1);
      }
    } catch {
      // тихая сетевая ошибка — следующий триггер (pan/zoom) попробует снова,
      // hasMoreHistoryRef не трогаем (не факт, что история кончилась)
    } finally {
      if (!signal.aborted) {
        loadingHistoryRef.current = false;
        setLoadingHistory(false);
      }
    }
  }, [data, symbol, exchange, range]);

  const redrawAllRef = useRef<(click?:boolean) => void>(() => {});
  const {
    viewRef, layoutRef, boundsRef, hoverRef, snappedRef, drawingDragRef, drawingResizeRef,
    onMove, onLeave, onDown, onUp, onDouble, onClick, onKeyDown, zoomTime, scheduleRedraw,
  } = useChartInteractions({
    canvasRef,
    getCandles: getMergedCandles,
    getDrawings: () => drawings,
    showDrawings,
    magnet,
    locked: drawingsLocked,
    activeTool,
    setActiveTool,
    drawingPoints,
    setDrawingPoints,
    selectedDrawingId,
    setSelectedDrawingId,
    setShowDrawingEditor,
    saveDrawing,
    updateDrawing,
    redraw: click => redrawAllRef.current(click),
    clearInspection: () => readout.current?.clear(),
    getHasMoreHistory: () => hasMoreHistoryRef.current,
    onNeedHistory: () => { void loadMoreHistory(); },
    onDrawingMoved: handleDrawingMoved,
    onDeleteSelected: handleDeleteSelectedDrawing,
  });
  // Загрузка в две фазы: сначала свечи, потом наложения.
  //
  // Свечи читаются из ObCandle по первичному ключу — это десятки миллисекунд,
  // и график с настоящими осями появляется сразу. Карта лимиток за то же окно
  // (до года данных) считается заметно дольше, и раньше страница ждала её,
  // чтобы показать хоть что-нибудь. Теперь она ложится поверх уже готового
  // графика, а `overlaysLoading` рисует на её слое индикатор загрузки.
  //
  // Фазы идут ПОСЛЕДОВАТЕЛЬНО, а не параллельно: тяжёлая агрегация иначе
  // конкурирует со свечами за пул соединений Prisma и за ядра сервера, и
  // свечи приходят почти одновременно с ней — то есть весь смысл теряется.
  const mainRequest = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    mainRequest.current?.abort();
    const controller = new AbortController();
    mainRequest.current = controller;
    const { signal } = controller;
    let receivedCandles = false;
    try {
      const q = new URLSearchParams({range, symbol, exchange}).toString();
      // Фаза 1 — свечи.
      const res = await fetch(`/api/orderflow/candles?${q}`, {signal});
      const d = await res.json();
      if (signal.aborted) return;
      setLoadedKey(marketKey);
      setRefreshing(false);
      if (!res.ok) {
        setError(d.error ?? "Error");
        setData(null);
        return;
      }
      receivedCandles = true;
      setError(null);
      offRef.current = null;
      setData({ ...d, heatmap: null, delta: null, footprint: null, bigTrades: [] });

      // Фаза 2 — наложения на ту же границу окна, что у свечей.
      setOverlaysLoading(true);
      const res2 = await fetch(`/api/orderflow?${q}&tz=${timezone}&candles=0&to=${d.to}`, {signal});
      if (signal.aborted) return;
      if (res2.status === 403) return setFeatureBlocked(true);
      if (!res2.ok) {
        // Свечи уже нарисованы — страница остаётся рабочей, сообщаем только про
        // наложения.
        const err = await res2.json().catch(() => ({}));
        console.warn("[orderflow] overlays failed:", err?.error);
        return;
      }
      const d2 = await res2.json();
      if (signal.aborted) return;
      if (d2.indicators) setAccess(d2.indicators);
      setData((prev) => (prev ? { ...prev, ...d2, candles: prev.candles } : prev));
    } catch (e) {
      if (signal.aborted) return;
      if (!receivedCandles) setData(null);
      setError("Network error");
      console.error("[orderflow] load error:", e);
    } finally {
      if (!signal.aborted) {
        setLoadedKey(marketKey);
        setRefreshing(false);
        setOverlaysLoading(false);
        mainRequest.current = null;
      }
    }
  }, [range, symbol, exchange, timezone, marketKey]);

  useEffect(() => {
    // Ждём чтения сохранённых настроек: иначе первый запрос уходит за
    // дефолтным BTCUSDT 5m, а не за тем, что человек выбрал в прошлый раз.
    if (!enabled) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load updates state only after the network response
    void load();
    return () => mainRequest.current?.abort();
  }, [load, enabled]);

  useEffect(() => {
    const s = readChartPrefs(PREFS_KEY);
    /* eslint-disable react-hooks/set-state-in-effect -- localStorage читается только на клиенте */
    // Учитываем прямую ссылку до первого запроса карты.
    const query = new URLSearchParams(window.location.search);
    const linkedSymbol = query.get("symbol");
    const linkedExchange = query.get("exchange");
    const linked = linkedSymbol && linkedExchange
      && FALLBACK_SYMBOLS.includes(linkedSymbol) && FALLBACK_EXCHANGES.includes(linkedExchange);
    const savedRange = (linked && prefString(query.get("range"), RANGES)) || prefString(s.range, RANGES);
    if (savedRange) setRange(savedRange);
    if (linked) {
      setSymbol(linkedSymbol);
      setExchange(linkedExchange);
    } else {
      if (typeof s.symbol === "string") setSymbol(s.symbol);
      // "all" когда-то был вариантом в списке бирж — старую запись игнорируем.
      if (typeof s.exchange === "string" && s.exchange !== "all") setExchange(s.exchange);
    }
    const saved = mapPrefs(s);
    if (s.filters === undefined && window.matchMedia?.("(max-width: 750px)").matches) saved.filters = false;
    setPrefs(saved);
    if (typeof s.minPct === "number") setMinPct(Math.max(0,Math.min(100,s.minPct)));
    if (typeof s.brightness === "number") setBrightness(Math.max(0,Math.min(100,s.brightness)));
    if (typeof s.clusters === "boolean") setClusters(s.clusters);
    if (typeof s.showLiq === "boolean") setShowLiq(s.showLiq);
    if (typeof s.showDivergence === "boolean") setShowDivergence(s.showDivergence);
    if (typeof s.showVpOverlay === "boolean") setShowVpOverlay(s.showVpOverlay);
    if (typeof s.showAbsorption === "boolean") setShowAbsorption(s.showAbsorption);
    if (typeof s.showDrawings === "boolean") setShowDrawings(s.showDrawings);
    setHydrated(true);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    writeChartPrefs(PREFS_KEY, { ...prefs, range, symbol, exchange, minPct, brightness, clusters, showLiq, showDivergence, showVpOverlay, showAbsorption, showDrawings });
    // showDivergence раньше не было в зависимостях: тумблер дивергенций
    // сохранялся, только если следом трогали что-то ещё.
  }, [hydrated, prefs, range, symbol, exchange, minPct, brightness, clusters, showLiq, showDivergence, showVpOverlay, showAbsorption, showDrawings]);

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        const res = await fetch("/api/orderflow/meta", { signal: controller.signal });
        if (res.status === 403) setFeatureBlocked(true);
        if (!res.ok) return;
        const m = await res.json();
        if (controller.signal.aborted) return;
        const flags = m.indicators;
        // Запоздалый ответ метаданных не должен затереть свежие права из наложений.
        setAccess(current => current ?? {
          orderflowDepth: flags?.orderflowDepth !== false,
          orderflowTape: flags?.orderflowTape !== false,
          volumeProfile: flags?.volumeProfile !== false,
          divergenceScanner: flags?.divergenceScanner !== false,
          imbalanceIndicator: flags?.imbalanceIndicator !== false,
        });
        if (Array.isArray(m.symbols) && m.symbols.length) {
          setMetaSymbols(m.symbols);
          // Сохранённой монеты может уже не быть в списке — тогда откатываемся
          // на первую доступную, иначе селектор показывает пустое значение.
          setSymbol((prev) => (m.symbols.includes(prev) ? prev : m.symbols[0]));
        }
        if (Array.isArray(m.exchanges) && m.exchanges.length) {
          setMetaExchanges(m.exchanges);
          setExchange((prev) => (m.exchanges.includes(prev) ? prev : m.exchanges[0]));
        }
        if (m.minCoins && typeof m.minCoins === "object") setMetaMinCoins(m.minCoins);
      } catch {
        // оставляем дефолты
      }
    })();
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    drawingsRequest.current = controller;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- state updates follow the asynchronous drawings request
    void loadDrawings(controller.signal);
    return () => controller.abort();
  }, [loadDrawings, enabled]);

  // LIVE идёт двумя разными темпами, потому что данные живут по-разному.
  //
  // Цена и текущая свеча меняются каждую секунду — их тянем часто, и это
  // дёшево (чтение ObCandle по первичному ключу).
  //
  // Карта лимиток за окно шириной до года за 5 секунд не меняется вообще:
  // прибавляется один минутный бакет из сотен тысяч. Раньше её пересчитывали
  // на каждом тике вместе со свечами — это и была основная нагрузка на сервер
  // от одной открытой вкладки. Теперь наложения обновляются раз в минуту, ровно
  // с тем шагом, с каким сервер выравнивает границу окна: чаще просто нечего
  // показывать, тот же ответ вернётся из кэша.
  const LIVE_CANDLES_MS = 5000;
  const LIVE_OVERLAYS_MS = 60_000;

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const { signal } = controller;
    const q = new URLSearchParams({range, symbol, exchange}).toString();

    let fetchingCandles = false;
    let fetchingOverlays = false;
    const tickCandles = async () => {
      if (document.hidden || !navigator.onLine || mainRequest.current || fetchingCandles) return;
      fetchingCandles = true;
      try {
        const res = await fetch(`/api/orderflow/candles?${q}`, {signal});
        if (!res.ok || signal.aborted) return;
        const d = await res.json();
        if (signal.aborted || mainRequest.current) return;
        // Наложения не трогаем — они живут своим циклом.
        setData((prev) => (prev && prev.to > d.to ? prev : prev ? { ...prev, candles: d.candles, to: d.to } : d));
        setError(null);
      } catch {
        // The next tick will retry.
      } finally {
        fetchingCandles = false;
      }
    };

    const tickOverlays = async () => {
      if (document.hidden || !navigator.onLine || mainRequest.current || fetchingOverlays) return;
      fetchingOverlays = true;
      try {
        const res = await fetch(`/api/orderflow?${q}&tz=${timezone}&candles=0`, {signal});
        if (!signal.aborted && res.status === 403) return setFeatureBlocked(true);
        if (!res.ok || signal.aborted) return;
        const d = await res.json();
        if (signal.aborted || mainRequest.current) return;
        if (d.indicators) setAccess(d.indicators);
        setData((prev) => (prev ? { ...prev, ...d, candles: prev.candles, to: prev.to } : prev));
      } catch {
        // The next tick will retry.
      } finally {
        fetchingOverlays = false;
      }
    };

    const ivC = setInterval(tickCandles, LIVE_CANDLES_MS);
    const ivO = setInterval(tickOverlays, LIVE_OVERLAYS_MS);
    return () => {
      controller.abort();
      clearInterval(ivC);
      clearInterval(ivO);
    };
  }, [enabled, range, symbol, exchange, timezone]);

  const draw = useCallback((click = false) => {
    const cv = canvasRef.current;
    // Карта лимиток приходит второй фазой загрузки, поэтому её может ещё не
    // быть — свечи рисуем сразу, а heatmap ложится поверх, когда доедет.
    // Раньше здесь стоял ранний возврат по !data.heatmap, и график молчал всё
    // время, пока считалась тяжёлая агрегация.
    if (!cv || !data) return;
    const hm = usableHeatmap(data.heatmap);
    const candles = getMergedCandles();
    const surface = prepareMapCanvas(cv);
    if (!surface) return;
    const { ctx, W, H } = surface;
    ctx.fillStyle = CHART_COLORS.bg;
    ctx.fillRect(0, 0, W, H);

    const PP = profileWidth(W);
    const layout = computePlotLayout(W, H, PADB, PP);
    const { plotX, plotW, plotH } = layout;
    layoutRef.current = { plotX, plotW, plotH };

    // fullT0 расширяется влево по мере догрузки истории (historyRef) — иначе
    // pan/zoom клэмпились бы по исходному окну data.from и не давали уйти
    // в уже подгруженную историю (см. LAZY_HISTORY_PLAN.md).
    const fullT0 = candles.length ? Math.min(data.from, candles[0].t) : data.from;
    const fullT1 = data.to;
    let fYMin: number, fYMax: number, candleStep: number;
    const rc = rangeCacheRef.current;
    if (rc && rc.candles === candles && rc.priceMin === (hm?.priceMin ?? null) && rc.priceMax === (hm?.priceMax ?? null)
        && rc.segments === historyVersion) {
      fYMin = rc.fYMin;
      fYMax = rc.fYMax;
      candleStep = rc.candleStep;
    } else {
      // Без карты шкалу цен задают сами свечи.
      fYMin = hm ? hm.priceMin : Infinity;
      fYMax = hm ? hm.priceMax : -Infinity;
      for (const k of candles) {
        if (k.l < fYMin) fYMin = k.l;
        if (k.h > fYMax) fYMax = k.h;
      }
      // Границы по цене раньше считались только по ЖИВОМУ heatmap, поэтому
      // стены из догруженных кусков могли оказаться выше/ниже видимой области
      // и выглядеть как «истории нет».
      for (const seg of historySegmentsRef.current) {
        const shm = usableHeatmap(seg.heatmap);
        if (!shm) continue;
        if (shm.priceMin < fYMin) fYMin = shm.priceMin;
        if (shm.priceMax > fYMax) fYMax = shm.priceMax;
      }
      if (!Number.isFinite(fYMin) || !Number.isFinite(fYMax)) {
        // Ни карты, ни свечей — рисовать нечего.
        ruler.current?.project(null);
        return;
      }
      candleStep = candles.length > 1 ? candles[1].t - candles[0].t : (fullT1 - fullT0) / 40;
      rangeCacheRef.current = {
        candles, priceMin: hm?.priceMin ?? null, priceMax: hm?.priceMax ?? null,
        segments: historyVersion, fYMin, fYMax, candleStep,
      };
    }
    boundsRef.current = { t0: fullT0, t1: fullT1, y0: fYMin, y1: fYMax, step: candleStep };
    if (!viewRef.current) {
      const visible = VISIBLE_CANDLES[range] ?? DEFAULT_VISIBLE;
      viewRef.current = computeInitialView(candles, fullT0, fullT1, visible);
    }
    const v = viewRef.current;
    const t0 = v.t0;
    const t1 = v.t1;
    const yMin = v.y0;
    const yMax = v.y1;
    const xspan = t1 - t0 || 1;
    const sx = (ms: number) => plotX + ((ms - t0) / xspan) * plotW;
    ruler.current?.project({
      bars: candles, width: W, height: H, left: plotX, right: plotX + plotW, top: 0, bottom: plotH,
      min: yMin, max: yMax, step: candleStep, x: i => sx(candles[i].t + candleStep / 2),
    });
    const yspan = yMax - yMin || 1;
    const sy = (p: number) => plotH - ((p - yMin) / yspan) * plotH;

    // Keep drawing styles local to this frame when reusing the backing buffer.
    ctx.save();
    ctx.save();
    ctx.beginPath();
    ctx.rect(plotX, 0, plotW, plotH);
    ctx.clip();

    const [hmStart, hmEnd] = hm?.times.length ? columnBounds(hm.times) : [t0,t1];
    const hmX0 = sx(hmStart), hmX1 = sx(hmEnd);
    if (showLiq) {
      // Сначала — догруженные куски истории (каждый со своей сеткой времени и
      // цен), затем поверх живое окно. Без этого при скролле влево оставались
      // одни свечи: карта лимиток заканчивалась на границе исходного окна.
      const sig = `${minT}:${gamma}:${theme}`;
      if (segOffscreenRef.current.sig !== sig) {
        segOffscreenRef.current = { sig, map: new Map() };
      }
      const segMap = segOffscreenRef.current.map;
      ctx.imageSmoothingEnabled = false;
      for (const from of segMap.keys()) {
        if (!historySegmentsRef.current.some(segment => segment.from === from)) segMap.delete(from);
      }
      for (const seg of historySegmentsRef.current) {
        const shm = usableHeatmap(seg.heatmap);
        if (!shm || !shm.cols || !shm.times.length) continue;
        const [segT0, segT1] = columnBounds(shm.times);
        if (segT1 < t0 || segT0 > t1) continue; // целиком за пределами видимого окна
        let raster = segMap.get(seg.from);
        if (!raster) {
          raster = buildOffscreen(shm, minT, gamma, theme);
          segMap.set(seg.from, raster);
        }
        const x0 = sx(segT0);
        const x1 = sx(segT1);
        const yTop = sy(shm.priceMax);
        const yBot = sy(shm.priceMin);
        ctx.drawImage(
          raster,
          0, 0, shm.cols, shm.bins,
          x0, yTop, Math.max(1, x1 - x0), Math.max(1, yBot - yTop),
        );
      }
      ctx.imageSmoothingEnabled = true;

      if (hm) {
      const key = sig;
      if (!offRef.current || offRef.current.key !== key || offRef.current.source !== hm) {
        offRef.current = { key, source: hm, canvas: buildOffscreen(hm, minT, gamma, theme) };
      }
      const hmYTop = sy(hm.priceMax);
      const hmYBot = sy(hm.priceMin);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(
        offRef.current.canvas,
        0, 0, hm.cols, hm.bins,
        hmX0, hmYTop, Math.max(1, hmX1 - hmX0), Math.max(1, hmYBot - hmYTop),
      );
      ctx.imageSmoothingEnabled = true;

      if (hm.maxVal > 0) {
        const colSpanMs = ((hm.times[1] ?? t0) - (hm.times[0] ?? t0)) || xspan / hm.cols;
        const cellW = (colSpanMs / xspan) * plotW;
        const priceStep = (hm.priceMax - hm.priceMin) / hm.bins;
        const cellH = (priceStep / yspan) * plotH;
        if (cellW >= 30 && cellH >= 11) {
          ctx.font = `${Math.min(11, Math.max(7, cellH - 2))}px ui-sans-serif, system-ui`;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          for (let c = 0; c < hm.cols; c++) {
            const x = sx(hm.times[c]);
            if (x < plotX - cellW || x > plotX + plotW + cellW) continue;
            const col = hm.grid[c];
            for (let b = 0; b < hm.bins; b++) {
              const val = col[b];
              if (val / hm.maxVal < Math.max(minT, .2)) continue;
              if ((b > 0 && col[b - 1] > val) || (b < hm.bins - 1 && col[b + 1] > val)) continue;
              if ((hm.grid[c - 1]?.[b] ?? 0) > val || (hm.grid[c + 1]?.[b] ?? 0) > val) continue;
              const price = hm.priceMin + ((b + 0.5) / hm.bins) * (hm.priceMax - hm.priceMin);
              const y = sy(price);
              if (y < 0 || y > plotH) continue;
              ctx.fillStyle = CHART_COLORS.tooltipText;
              ctx.fillText(fmtVal(val), x, y, cellW - 3);
            }
          }
          ctx.textAlign = "left";
          ctx.textBaseline = "alphabetic";
        }
      }
      } // if (hm)
    }
    const anchor = !activeTool && !click && readout.current?.anchor;
    const lower = !anchor && !activeTool && studyHover.current;
    let hov = anchor ? { mx: sx(anchor.time), my: sy(anchor.price) } : hoverRef.current;
    if (lower) {
      const time = t0 + ((lower.mx - plotX) / plotW) * xspan;
      const bar = candleAtTime(candles, time, candleStep);
      hov = { mx: lower.mx, my: bar ? Math.max(0, Math.min(plotH, sy(bar.c))) : plotH };
    }
    crosshairX.current = hov?.mx;
    const hit = regions.length ? paintZones(ctx, regions, prefs.depth.opacity, sx, sy, layout, lower ? null : hov) : undefined;
    ctx.restore();

    if (prefs.depth.visible && prefs.depth.profile && panel?.profile) {
      paintProfile(ctx, panel.profile, PP, plotH, sy);
    } else if (showLiq && hm && hm.profileMax > 0) {
      const pb = hm.profileBid;
      const pa = hm.profileAsk;
      const hmSpan = hm.priceMax - hm.priceMin || 1;
      const binH = Math.max(1, plotH / hm.bins);
      for (let b = 0; b < hm.bins; b++) {
        const vol = pb[b] + pa[b];
        if (vol <= 0) continue;
        const priceC = hm.priceMin + ((b + 0.5) / hm.bins) * hmSpan;
        const y = sy(priceC);
        if (y < 0 || y > plotH) continue;
        const len = (vol / hm.profileMax) * (PP - 6);
        ctx.fillStyle = pb[b] >= pa[b] ? "rgba(22,199,132,0.75)" : "rgba(234,57,67,0.75)";
        ctx.fillRect(PADL, y - binH / 2, len, Math.max(1, binH));
      }
      ctx.strokeStyle = CHART_COLORS.grid;
      ctx.beginPath();
      ctx.moveTo(plotX - 1, 0);
      ctx.lineTo(plotX - 1, plotH);
      ctx.stroke();
    }

    drawPriceGrid(ctx, layout, yMin, yMax, sy);
    drawTimeGrid(ctx, layout, t0, t1, timezone, sx);

    ctx.save();
    ctx.beginPath();
    ctx.rect(plotX, 0, plotW, plotH);
    ctx.clip();

    const fp = mergedFootprint;

    // Профиль объёма — ПОД свечами и кластерами: это фон с уровнями, поверх
    // него всё остальное должно читаться. Считается по видимому окну из
    // footprint (реальный объём по каждой цене), а не берётся из панели:
    // панель показывает фиксированный период, не связанный с тем, что на
    // экране после зума/панорамы.
    const profile = access?.volumeProfile && showVpOverlay && fp
      ? drawVolumeProfileOverlay(ctx, sy, plotX, plotW, plotH, getProfile(fp.candles, t0, t1), {hover:hov})
      : undefined;

    const colW = fp ? (fp.interval / xspan) * plotW : 0;
    if (clusters && fp && fp.maxVol > 0 && fp.candles.length) {
      const rowPx = colW >= 80 ? 12 : colW >= 50 ? 10 : colW >= 32 ? 8 : 6;
      const wickW = Math.min(3, Math.max(1, colW * 0.05));
      const maxBarW = Math.max(4, colW - wickW * 3 - wickW * 3 - 2);
      const showNums = rowPx >= 8;
      const fontPx = Math.min(11, Math.max(7, rowPx - 1));
      if (showNums) {
        ctx.font = `${fontPx}px ui-sans-serif, system-ui`;
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
      }
      const fpCache = footprintRowsCacheRef.current;
      let byCandle: Map<number, { rows: Map<number, { buy: number; sell: number }>; cMax: number }>;
      if (fpCache && fpCache.fp === fp && fpCache.rowPx === rowPx && fpCache.yMin === yMin && fpCache.yMax === yMax && fpCache.plotH === plotH) {
        byCandle = fpCache.byCandle;
      } else {
        byCandle = new Map();
        for (const fc2 of fp.candles) {
          const rows = new Map<number, { buy: number; sell: number }>();
          for (const lvl of fc2.levels) {
            if (lvl.buy + lvl.sell <= 0) continue;
            const y = sy(lvl.price);
            if (y < -rowPx || y > plotH + rowPx) continue;
            const ri = Math.floor(y / rowPx);
            const r = rows.get(ri) ?? { buy: 0, sell: 0 };
            r.buy += lvl.buy; r.sell += lvl.sell;
            rows.set(ri, r);
          }
          let cMax = 0;
          for (const r of rows.values()) { const v = r.buy + r.sell; if (v > cMax) cMax = v; }
          byCandle.set(fc2.t, { rows, cMax });
        }
        footprintRowsCacheRef.current = { fp, rowPx, yMin, yMax, plotH, byCandle };
      }
      for (const fc of fp.candles) {
        const x0 = sx(fc.t + fp.interval / 2);
        if (x0 < plotX - colW || x0 > plotX + plotW + colW) continue;
        const agg = byCandle.get(fc.t);
        if (!agg || agg.cMax <= 0) continue;
        const { rows, cMax } = agg;
        for (const [ri, r] of rows) {
          const vol = r.buy + r.sell;
          const len = Math.max(1, (vol / cMax) * maxBarW);
          const y = ri * rowPx;
          ctx.fillStyle = r.buy >= r.sell ? "rgba(15,136,90,0.6)" : "rgba(160,39,46,0.6)";
          ctx.fillRect(x0 + 1, y, len, Math.max(1, rowPx - 0.6));
          if (showNums) {
            const label = fmtVal(vol);
            const w = ctx.measureText(label).width;
            if (len >= w + 6) {
              ctx.fillStyle = CHART_COLORS.tooltipText;
              ctx.fillText(label, x0 + 4, y + rowPx / 2);
            }
          }
        }
      }
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
    }

    drawCandlesticks(ctx, candles, sx, sy, plotX, plotW, xspan, { clusters, colW });
    if (!hasMoreHistoryRef.current && candles.length) {
      drawHistoryStartBoundary(ctx, sx(candles[0].t), layout, t("of.historyStart"));
    }
    ctx.restore();

    if (showDrawings && drawings.length) {
      const dd = drawingDragRef.current;
      const rs = drawingResizeRef.current;
      if (dd) {
        let adjusted: DrawingRow[];
        if (rs) {
          // RESIZE: используем новые точки напрямую (не offset)
          adjusted = drawings.map(d => {
            if (d.id !== dd.drawingId) return d;
            return { ...d, points: JSON.stringify(dd.originalPoints) };
          });
        } else {
          // DRAG: применяем смещение к оригинальным точкам
          adjusted = drawings.map(d => {
            if (d.id !== dd.drawingId) return d;
            try {
              const pts = JSON.parse(d.points) as DrawingPoint[];
              const shifted = pts.map(p => ({
                t: Math.round(p.t + dd.dx),
                price: p.price - dd.dy,
              }));
              return { ...d, points: JSON.stringify(shifted) };
            } catch { return d; }
          });
        }
        drawDrawings(ctx, sx, sy, plotX, plotW, plotH, adjusted, selectedDrawingId, layout, candles);
      } else {
        drawDrawings(ctx, sx, sy, plotX, plotW, plotH, drawings, selectedDrawingId, layout, candles);
      }
    }

    // Live-preview при рисовании: от первой точки до курсора
    if (activeTool && drawingPoints.length === 1) {
      if (hov && hov.mx >= plotX && hov.mx <= plotX + plotW && hov.my >= 0 && hov.my <= plotH) {
        const x1 = sx(drawingPoints[0].t);
        const y1 = sy(drawingPoints[0].price);
        // Если магнит включён — рисуем preview к snapped позиции
        let x2 = hov.mx;
        let y2 = hov.my;
        if (magnet && snappedRef.current) {
          x2 = sx(snappedRef.current.t);
          y2 = sy(snappedRef.current.price);
        }
        ctx.save();
        ctx.strokeStyle = CHART_COLORS.drawing;
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 4]);
        ctx.globalAlpha = 0.6;
        if (activeTool === "trend_line") {
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();
        } else if (activeTool === "rectangle") {
          const rx0 = Math.min(x1, x2);
          const rx1 = Math.max(x1, x2);
          const ry0 = Math.min(y1, y2);
          const ry1 = Math.max(y1, y2);
          ctx.strokeRect(rx0, ry0, rx1 - rx0, ry1 - ry0);
        }
        ctx.restore();
      }
    }

    if (showAbsorption && absorptionSignals.length) {
      drawAbsorptionMarkers(ctx, sx, sy, plotX, plotW, plotH, absorptionSignals, candles);
    }

    if (access?.divergenceScanner && showDivergence && divergenceSignals.length) {
      // Дивергенция считается на сервере с более широким lookback, чем окно
      // реально загруженных свечей — метки старше первой загруженной свечи
      // фильтруем, иначе при зуме/панораме за пределы загруженных данных они
      // «висят» без свечей под собой.
      const firstCandleT = candles[0]?.t;
      const lastCandleT = candles[candles.length - 1]?.t;
      const visibleDivergenceSignals = firstCandleT !== undefined && lastCandleT !== undefined
        ? divergenceSignals.filter(s => s.t >= firstCandleT && s.t <= lastCandleT)
        : divergenceSignals;
      drawDivergenceMarkers(ctx, sx, sy, plotX, plotW, plotH, visibleDivergenceSignals);
    }

    const currentCandle = candles.at(-1);
    const last = currentCandle?.c ?? hm?.price ?? 0;
    const yp = sy(last);
    const tagColor = currentCandle && last !== currentCandle.o
      ? last > currentCandle.o ? CHART_COLORS.up : CHART_COLORS.down : CHART_COLORS.accent;
    drawLastPriceTag(ctx, last, yp, layout, tagColor, marketPrice(last));

    // Инструмент слева вверху и водяной знак справа внизу — после данных,
    // но до курсора: см. drawChartWatermarks.
    drawChartWatermarks(ctx, "", layout);

    if (hov && hov.mx >= plotX && hov.mx <= plotX + plotW && hov.my >= 0 && hov.my <= plotH) {
      // Если активен инструмент рисования и магнит — смещаем перекрестие к snapped позиции
      let cx = hov.mx;
      let cy = hov.my;
      if (activeTool && magnet && snappedRef.current) {
        cx = sx(snappedRef.current.t);
        cy = sy(snappedRef.current.price);
      }
      drawCrosshair(ctx, cx, cy, layout);
      // Если магнит активен — рисуем маркер притягивания
      if (activeTool && magnet && snappedRef.current) {
        ctx.fillStyle = CHART_COLORS.drawing;
        ctx.beginPath();
        ctx.arc(cx, cy, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = CHART_COLORS.bg;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(cx, cy, 7, 0, Math.PI * 2);
        ctx.stroke();
        ctx.lineWidth = 1;
      }

      const ms = t0 + ((cx - plotX) / plotW) * xspan;
      const priceH = yMin + (1 - cy / plotH) * yspan;

      drawPriceCrosshairTag(ctx, priceH, cy, layout, marketPrice(priceH));
      const cndl = candleAtTime(candles, ms, candleStep);
      drawTimeCrosshairTag(ctx, fmtCrosshairLabel(cndl?.t ?? ms, timezone, locale), cx, layout);

      // Follow the same stacking order as the canvas, including historical rasters.
      let wall;
      if (showLiq && !hit && !lower) {
        wall = hm ? wallAt(hm, ms, priceH, minT) : undefined;
        for (let i = historySegmentsRef.current.length - 1; !wall && i >= 0; i--) {
          const segment = usableHeatmap(historySegmentsRef.current[i].heatmap);
          if (segment) wall = wallAt(segment, ms, priceH, minT);
        }
      }
      const cell = lower && heat
        ? heat.cells[heat.times.findIndex(t => ms >= t - heat.step / 2 && ms < t + heat.step / 2)]?.[lower.band]
        : undefined;
      readout.current?.update({ time:ms, price:priceH, candle:cndl, zone:hit, wall, imbalance:cell,
        profile: hit || wall || lower ? undefined : profile }, click);
    } else readout.current?.update();
    ctx.restore();
  }, [access, data, theme, regions, heat, getProfile, prefs.depth, panel, minT, gamma, clusters, showLiq, showVpOverlay, showDivergence, divergenceSignals, showAbsorption, absorptionSignals, showDrawings, drawings, selectedDrawingId, t, range, timezone, locale, activeTool, drawingPoints, magnet, getMergedCandles, mergedFootprint, historyVersion, boundsRef, drawingDragRef, drawingResizeRef, hoverRef, layoutRef, snappedRef, viewRef]);

  const drawDelta = useCallback(() => {
    const cv = deltaRef.current;
    if (!cv || !data) return;
    const surface = prepareMapCanvas(cv);
    if (!surface) return;
    const { ctx, W, H } = surface;
    // Общая со свечами шкала. За границей загруженных данных оставляем пробел.
    const t0 = viewRef.current?.t0 ?? data.from;
    const t1 = viewRef.current?.t1 ?? data.to;
    const viewingUnpaginatedHistory = t0 < data.from;
    const empty = needsDepth(indicator)
      ? feed.error ? t(feed.error) : !panel ? t("common.loading") : indicator === "tradeDelta" ? l.noTradeDelta : l.missing
      : overlaysLoading ? t("common.loading") : t(viewingUnpaginatedHistory ? "of.noDeltaHistory" : "of.noDelta");
    ctx.save();
    const focus = paintStudy(ctx, study, theme, W, H, t0, t1, crosshairX.current, empty);
    studyValues.current?.(focus ?? -1, study.kind === "heat" ? studyHover.current?.band ?? 0 : 0);
    ctx.restore();
  }, [data, study, theme, indicator, overlaysLoading, feed.error, panel, t, l, viewRef]);

  const redrawAll = useCallback((click = false) => {
    draw(click);
    drawDelta();
  }, [draw, drawDelta]);
  useEffect(() => { redrawAllRef.current = redrawAll; }, [redrawAll]);

  // При смене пары/биржи/таймфрейма старый viewRef (масштаб цены/времени)
  // остаётся от прежнего инструмента, пока не придут новые данные — если
  // сбрасывать viewRef сразу в load() (до ответа fetch), возникает окно,
  // когда график рисуется вообще без view (пусто) до следующего пересчёта.
  // Сбрасываем и форсируем перерисовку здесь — в эффекте, который гарантированно
  // видит уже применённые свежие `candles` (не нужен двойной клик, чтобы починить).
  const lastResetKeyRef = useRef<string>("");
  useEffect(() => {
    if (!data) return;
    if (marketKey === lastResetKeyRef.current) return;
    lastResetKeyRef.current = marketKey;
    viewRef.current = null;
    hoverRef.current = null;
    studyHover.current = null;
    setDrawingPoints([]);
    setSelectedDrawingId(null);
    setShowDrawingEditor(false);
    setCanUndoMove(false);
    lastMovedDrawingRef.current = null;
    historyRef.current = [];
    historySegmentsRef.current = [];
    segOffscreenRef.current = { sig: "", map: new Map() };
    hasMoreHistoryRef.current = true;
    earliestFetchedRef.current = null;
    setHistoryVersion((v) => v + 1);
    setLoadingHistory(false);
  }, [data, marketKey, viewRef, hoverRef]);

  // Slider edits affect only the main chart. Resizing and panning still redraw both.
  useEffect(draw, [draw]);
  useEffect(drawDelta, [drawDelta]);
  const hasChart = !featureBlocked && !!(data?.candles?.length || data?.heatmap);
  useEffect(() => {
    if (!hasChart) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onResize = () => redrawAllRef.current();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", onResize);
      return () => window.removeEventListener("resize", onResize);
    }
    const observer = new ResizeObserver(onResize);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [hasChart, marketKey]);

  const hm = data?.heatmap ?? null;
  const SELECT = "input-base text-sm py-1.5 cursor-pointer";
  const threshold = metaMinCoins[`${symbol.toUpperCase()}|${exchange}`]
    ?? metaMinCoins[`${symbol.toUpperCase()}|${exchange.endsWith("-futures") ? "futures" : "spot"}`]
    ?? (market ? 0 : bigLimitFor(symbol));
  const base = baseAsset(symbol);
  const last = data?.candles?.at(-1);
  const filters = fsActive ? fullSettings : prefs.filters;
  const toggleFull = () => { setFullSettings(false); fsToggle(); };

  if (featureBlocked) {
    return (
      <div className="p-6 md:p-8 max-w-2xl">
        <div className="card p-6 flex items-start gap-3 border-loss/30">
          <ShieldAlert size={24} className="text-loss shrink-0 mt-0.5" />
          <div>
            <div className="font-medium text-fg">{locale === "ru" ? "Доступ запрещён" : "Access denied"}</div>
            <p className="mt-1 text-sm text-muted">
              {apiMessage("Раздел «Карта ордеров» временно отключён администратором.", locale)}
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.page} data-palette={theme}>
      <div ref={fsRef} className={clsx(styles.workspace, fsActive && styles.full)}>
        <header className={styles.header}>
          <h1 title={t("of.subtitle")}><Layers size={20} />{t("of.title")}</h1>
          <div className={styles.selects}>
          <Select className={SELECT} value={symbol} onChange={(e) => setSymbol(e.target.value)} title={t("of.hintSymbol")}>
            {metaSymbols.map((s) => <option key={s} value={s}>{s}</option>)}
          </Select>
          <Select className={SELECT} value={exchange} onChange={(e) => setExchange(e.target.value)} title={t("of.hintExchange")}>
            {metaExchanges.map((x) => <option key={x} value={x}>{x}</option>)}
          </Select>
          <Select
            className={SELECT}
            value={range}
            onChange={(e) => setRange(e.target.value)}
            title={t("of.hintTimeframe")}
          >
            {RANGES.map((r) => <option key={r} value={r}>{r}</option>)}
          </Select>
            <button type="button" className={styles.icon} onClick={() => { setRefreshing(true); void load(); }} title={t("of.hintRefresh")} aria-label={t("of.hintRefresh")} disabled={loading}>
              <RefreshCw size={15} className={loading ? "animate-spin" : ""} />
            </button>
          </div>
          <button type="button" className={styles.settings} aria-label={l.filters} aria-expanded={filters}
            onClick={() => fsActive ? setFullSettings(!filters) : change({filters: !filters})}>
            <SlidersHorizontal size={15}/><span>{l.filters}</span><ChevronDown size={13}/>
          </button>
        </header>
        {filters && <MapControls prefs={prefs} change={change} market={market} depthAllowed={depthAllowed} supported={!!interval}
          supportsObserved={!!interval && MINUTES[interval] < 240}
          minPct={minPct} brightness={brightness} setMinPct={setMinPct} setBrightness={setBrightness}
          layers={[
            ["of.showLiq", "of.hintShowLiq", showLiq, setShowLiq],
            ["of.clusters", "of.hintClusters", clusters, setClusters],
            access?.divergenceScanner && ["of.divergence", "of.hintDivergence", showDivergence, setShowDivergence],
            access?.volumeProfile && ["of.vpOverlay", "of.hintVpOverlay", showVpOverlay, setShowVpOverlay],
            ["of.absorption", "of.hintAbsorption", showAbsorption, setShowAbsorption],
          ]}/>}
        {!loadingMarket && error && <div role="alert" className="p-3 text-sm text-loss">{errorText(error)}</div>}
        <ChartHeader key={hasChart ? marketKey : "empty"} ref={readout}
          symbol={symbol} interval={range} base={base} last={last} onLeave={onLeave}
          icon={market && <span aria-hidden className={styles.coin} data-asset={base}>{base === "ETH" ? "Ξ" : "₿"}</span>}
          fullscreen={<FullscreenButton active={fsActive} onToggle={toggleFull}/>}
          showWalls={showLiq} showProfile={!!access?.volumeProfile && showVpOverlay}
          zones={regions} renderZone={(zone, pinned) => <ZoneSummary zone={zone} pinned={pinned} locale={locale}/>}>
          {time => <div className={styles.summary}>
            {time && <span className={styles.timestamp}>{time}</span>}
            <span className={styles.venue}>{market ? "Binance " + (exchange.endsWith("spot") ? l.spot : l.futures) : exchange}</span>
            {interval && prefs.depth.visible && panel?.coverage && (
              <DepthCoverage coverage={panel.coverage} locale={locale} className={styles.coverage}/>
            )}
            {showLiq && threshold > 0 && <span className={styles.limit} title={t("of.onlyBigLimits", {n:threshold,coin:base})}>
              {l.limits} {threshold.toLocaleString(locale)} {base}
            </span>}
          </div>}
        </ChartHeader>
        {loadingMarket || (loading && !data?.candles?.length) ? (
          <BtcSpinner label={t("common.loading")} />
        ) : !data?.candles?.length && !hm ? (
          <div className="p-10 text-center text-muted">{t("of.empty")}</div>
        ) : (
          <>
            <div className={styles.chart}>
            {showDrawingEditor && selectedDrawingId && (() => {
              const d = drawings.find(dd => dd.id === selectedDrawingId);
              if (!d) return null;
              return (
                <DrawingEditor
                  drawing={d}
                  apiBase="/api/orderflow/drawings"
                  onPatched={(id, p) => setDrawings(prev => prev.map(dd => dd.id === id ? { ...dd, ...p } : dd))}
                  onDelete={(id) => void deleteDrawingById(id)}
                  onClose={() => { setSelectedDrawingId(null); setShowDrawingEditor(false); }}
                />
              );
            })()}
              <DrawingToolbar locale={locale} activeTool={activeTool} onSelectTool={setActiveTool} magnet={magnet} onToggleMagnet={() => setMagnet(v => !v)} showDrawings={showDrawings} onToggleShowDrawings={() => setShowDrawings(v => !v)} locked={drawingsLocked} onToggleLocked={() => setDrawingsLocked(v => !v)} canUndoMove={canUndoMove} onUndoMove={handleUndoMove} />
              <div className={styles.plot}>
                <canvas
                  ref={canvasRef} aria-label={symbol + " · " + exchange + " · " + range}
                  className="w-full h-full absolute inset-0"
                  tabIndex={0}
                  onMouseMove={onMove} onMouseLeave={onLeave}
                  onMouseDown={onDown} onMouseUp={onUp} onDoubleClick={onDouble}
                  onClick={onClick} onKeyDown={onKeyDown}
                />
                <ChartRuler key={marketKey} ref={ruler} target={canvasRef} locale={locale} onStart={onLeave} />
                {(loadingHistory || overlaysLoading) && <div className={styles.loading}>
                  <RefreshCw size={13} className="animate-spin"/>
                  {t(loadingHistory ? "of.loadingHistory" : "of.loadingOverlays")}
                </div>}
                <div className={styles.zoom}>
                  <button type="button" onClick={() => zoomTime(1.25)} title={l.zoomOut} aria-label={l.zoomOut}><Minus size={15}/></button>
                  <button type="button" onClick={() => zoomTime(.8)} title={l.zoomIn} aria-label={l.zoomIn}><Plus size={15}/></button>
                  <button type="button" onClick={onDouble} title={l.resetView} aria-label={l.resetView}><RotateCcw size={14}/></button>
                </div>
              </div>
            </div>
            <div className={styles.study}>
              <canvas ref={deltaRef} className="w-full h-full cursor-crosshair"
                aria-label={indicator === "cvd" ? "Δ / CVD" : indicator === "one" ? l.depth + " 1%" : indicator === "eight" ? l.depth + " 8%" : l[indicator]}
                onMouseMove={e => {
                  if (readout.current?.anchor || activeTool) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  const row = Math.floor((rect.bottom - 3 - e.clientY) / (rect.height - 6) * BANDS.length);
                  studyHover.current = {mx:e.clientX - rect.left, band:Math.max(0, Math.min(BANDS.length - 1, row))};
                  scheduleRedraw();
                }}
                onMouseLeave={() => { studyHover.current = null; scheduleRedraw(); }}
              />
            </div>
            <MapTabs prefs={prefs} active={indicator} change={change} available={tabs}>
              <StudyValues ref={studyValues} study={study} active={indicator} base={base}/>
            </MapTabs>
            <div className={styles.legend}>
              <span><i className="bg-profit"/>{l.bid}</span>
              <span><i className="bg-loss"/>{l.ask}</span>
              {interval && prefs.depth.visible && <span className={styles.zone} title={l.desc}>|Z| ≥ {formatThreshold(prefs.depth.threshold, locale)}</span>}
              {regions.some(z => z.observed) && <span title={l.observedHint}><i className={styles.hatch}/>{l.observedShort}</span>}
              {showAbsorption && <span><i className="bg-warn"/>{t("of.absorptionLabel")}</span>}
              {showLiq && hm && <span title={t("of.legendWalls") + " " + l.walls}>{t("of.maxWall")} {fmtVal(hm?.maxVal ?? 0)} {base}</span>}
              {depthStatus && <span role="status">{depthStatus}</span>}
              <span className="ml-auto" title={t("of.zoomHint")}>{l.live} {fmtTime(data!.to, timezone)}</span>
            </div>
          </>
        )}
      </div>
      {!fsActive && !loadingMarket && !!data && <>
        <div className={styles.details}>
          {details.map(key => <button key={key} type="button" aria-expanded={openDetail === key} onClick={() => setDetail(openDetail === key ? null : key)}>
            {t("of."+key)}<ChevronDown size={13}/>
          </button>)}
        </div>
        {openDetail === "volumeProfile" && <VolumeProfile base={base} data={vp.data?.volumeProfile ?? null} loading={vp.loading} error={errorText(vp.error)}/>}
        {openDetail === "imbalanceTitle" && <ImbalanceHeatmap data={imbalance.data?.imbalance ?? null} loading={imbalance.loading} error={errorText(imbalance.error)}/>}
        {openDetail === "divergenceTitle" && <DivergenceHistory signals={divergenceSignals} loading={divergence.loading} error={errorText(divergence.error)}/>}
        {openDetail === "absorptionTitle" && <AbsorptionPanel signals={absorptionSignals} loading={absorption.loading} error={errorText(absorption.error)}/>}
        {openDetail === "bigTrades" && (
          <div className="card p-3 mt-3">
            <div className="text-xs font-medium text-muted inline-flex items-center gap-1.5">
              {t("of.bigTrades")}
              <span title={t("of.bigTradesHint")} className="inline-flex cursor-help">
                <HelpCircle size={12} className="text-faint shrink-0" />
              </span>
            </div>
            <div className="text-[11px] text-faint mb-2">{t("of.bigTradesHint")}</div>
            {(data?.bigTrades?.length ?? 0) === 0 ? (
              <div className="text-xs text-faint">{t("of.noBig")}</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs tabular-nums">
                  <thead>
                    <tr className="text-faint text-left border-b border-border/50">
                      <th className="font-medium py-1 pr-3">
                        <span className="inline-flex items-center gap-1" title={t("of.thTradeTimeHint") || undefined}>
                          {t("of.thTime")} <HelpCircle size={10} className="text-faint shrink-0" />
                        </span>
                      </th>
                      <th className="font-medium py-1 pr-3">
                        <span className="inline-flex items-center gap-1" title={t("of.thExchangeHint") || undefined}>
                          {t("of.thExchange")} <HelpCircle size={10} className="text-faint shrink-0" />
                        </span>
                      </th>
                      <th className="font-medium py-1 pr-3">
                        <span className="inline-flex items-center gap-1" title={t("of.thSideHint") || undefined}>
                          {t("of.thSide")} <HelpCircle size={10} className="text-faint shrink-0" />
                        </span>
                      </th>
                      <th className="font-medium py-1 pr-3 text-right">
                        <span className="inline-flex items-center gap-1" title={t("of.thTradePriceHint") || undefined}>
                          {t("of.thPrice")} <HelpCircle size={10} className="text-faint shrink-0" />
                        </span>
                      </th>
                      <th className="font-medium py-1 pr-3 text-right">
                        <span className="inline-flex items-center gap-1" title={t("of.thSizeHint") || undefined}>
                          {t("of.thSize")}, {baseAsset(symbol)} <HelpCircle size={10} className="text-faint shrink-0" />
                        </span>
                      </th>
                      <th className="font-medium py-1 text-right">
                        <span className="inline-flex items-center gap-1" title={t("of.thValueHint") || undefined}>
                          {t("of.thValue")}, $ <HelpCircle size={10} className="text-faint shrink-0" />
                        </span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {data!.bigTrades.slice(0, 24).map((b, i) => (
                      <tr key={i} className="border-b border-border/20">
                        <td className="text-faint py-0.5 pr-3">{fmtTime(b.t, timezone)}</td>
                        <td className="text-faint/80 py-0.5 pr-3">{b.exchange}</td>
                        <td className={`py-0.5 pr-3 ${b.side === "buy" ? "text-profit" : "text-loss"}`}>
                          {b.side === "buy" ? "▲ " : "▼ "}{b.side === "buy" ? t("of.sideBuy") : t("of.sideSell")}
                        </td>
                        <td className="text-fg py-0.5 pr-3 text-right">{marketPrice(b.price)}</td>
                        <td className="text-fg py-0.5 pr-3 text-right">{b.qty.toFixed(3)}</td>
                        <td className="text-faint py-0.5 text-right">{fmtVal(b.qty * b.price)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </>}
    </div>
  );
}
