"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import clsx from "clsx";
import { TrendingUp, RefreshCw, HelpCircle } from "lucide-react";
import { ChartRuler, type RulerHandle } from "@/components/ChartRuler";
import { useI18n } from "@/lib/i18n/provider";
import { Select } from "@/components/Select";
import { useTheme } from "@/components/ThemeProvider";
import VolumeProfile from "@/components/VolumeProfile";
import ImbalanceHeatmap from "@/components/ImbalanceHeatmap";
import DivergenceHistory from "@/components/DivergenceHistory";
import DrawingToolbar from "@/components/DrawingToolbar";
import DrawingEditor from "@/components/DrawingEditor";
import FullscreenButton from "@/components/FullscreenButton";
import ChartHeader, { type ChartReadout } from "@/components/ChartHeader";
import { drawDrawings } from "@/components/DrawingOverlay";
import { drawDivergenceMarkers } from "@/components/DivergenceOverlay";
import { drawVolumeProfileOverlay } from "@/components/VolumeProfileOverlay";
import { cacheVisibleProfile, profileFromCandles } from "@/lib/visibleVolumeProfile";
import type { Imbalance, DivergenceSignal, VolumeProfile as VP } from "@/lib/orderflow";
import type { DrawingRow, DrawingToolType, DrawingPoint } from "@/lib/drawings";
import {
  type Candle,
  computePlotLayout,
  computeInitialView,
  drawPriceGrid,
  drawTimeGrid,
  drawCandlesticks,
  candleAtTime,
  drawCrosshair,
  drawLastPriceTag,
  drawPriceCrosshairTag,
  drawTimeCrosshairTag,
  drawChartWatermarks,
  drawDeltaCvdChart,
  drawTwoLineSeries,
  drawHistoryStartBoundary,
  fmtCrosshairLabel,
  CHART_COLORS,
  setChartTheme,
  buildTimeAxis,
  makeTimeProjection,
  type TimeAxis,
} from "@/lib/candlestickChart";
import { useChartInteractions } from "@/lib/useChartInteractions";
import { useFullscreen } from "@/lib/useFullscreen";
import { useWakeLock } from "@/lib/useWakeLock";
import SessionPicker from "@/components/SessionPicker";
import { drawSessionBoxes } from "@/lib/sessionOverlay";
import { sessionWindows, TRADING_SESSIONS, type SessionId } from "@/lib/tradingSessions";
import { readChartPrefs, writeChartPrefs, prefString } from "@/lib/chartPrefs";
import { appendOlderHistory } from "@/lib/chartHistory";
import { FOREX_TF_MS } from "@/lib/forexTimeframes";

// ─── Types ────────────────────────────────────────────────────────────────

type BaPoint = { t: number; bidSum: number; askSum: number; volSum: number };
type DeltaPoint = { t: number; delta: number; bidVol: number; askVol: number };
type CvdPoint = { t: number; cvd: number };

type FxResp = {
  symbol: string;
  range: string;
  from: number;
  to: number;
  candles: { t: string; o: number; h: number; l: number; c: number; v: number }[];
  ba: BaPoint[] | null;
  delta: DeltaPoint[] | null;
  cvd: CvdPoint[] | null;
  timezone: string;
};

/** Свеча графика + объём: нужен профилю объёма по видимому окну. */
type FxCandle = Candle & { v: number };

const RANGES = Object.keys(FOREX_TF_MS);
/** Ключ настроек панели графика в localStorage (см. lib/chartPrefs.ts). */
const PREFS_KEY = "forex.settings";
const VISIBLE_CANDLES: Record<string, number> = { "1m": 480, "5m": 480, "15m": 440, "1h": 400, "4h": 360, "12h": 320, "1d": 300, "1w": 52 };
const DEFAULT_VISIBLE = 360;
// Верхняя граница памяти для догруженной истории и правило обрезки —
// в lib/chartHistory.ts, общие с картой ордеров.

function parseTime(iso: string): number {
  return new Date(iso).getTime();
}

// ─── Page ─────────────────────────────────────────────────────────────────

export default function ForexView() {
  const { t, timezone, locale } = useI18n();
  const { theme } = useTheme();
  setChartTheme(theme);
  const [symbol, setSymbol] = useState("EUR/USD");
  const [range, setRange] = useState("1h");
  const [data, setData] = useState<FxResp | null>(null);
  // Пока загружается новый интервал, на экране остаются предыдущие свечи.
  const chartRange = data?.range ?? range;
  const candleStep = FOREX_TF_MS[chartRange];
  const [loading, setLoading] = useState(true);
  const [pairs, setPairs] = useState<string[]>([]);

  // Sub-component data
  const [vpData, setVpData] = useState<VP | null>(null);
  const [vpLoading, setVpLoading] = useState(false);
  const [vpError, setVpError] = useState<string | null>(null);
  const [imbData, setImbData] = useState<Imbalance | null>(null);
  const [imbLoading, setImbLoading] = useState(false);
  const [imbError, setImbError] = useState<string | null>(null);
  const [divSignals, setDivSignals] = useState<DivergenceSignal[]>([]);
  // Профиль объёма поверх свечей (VPVR). Выключен по умолчанию: наложение
  // затемняет правый край, где стоят самые свежие свечи, — это осознанный
  // выбор пользователя, а не то, что должно включаться само.
  const [showVpOverlay, setShowVpOverlay] = useState(false);

  // Подсветка торговых сессий (Токио/Лондон/Нью-Йорк). Каждая включается
  // отдельно: у одних вся торговля в лондонскую сессию, другим важен только
  // Нью-Йорк, и навязывать всем три коробки незачем.
  const [sessionIds, setSessionIds] = useState<SessionId[]>([]);

  const toggleSession = useCallback((id: SessionId) => {
    setSessionIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }, []);

  const toggleVpOverlay = useCallback(() => setShowVpOverlay((v) => !v), []);

  // Сканер дивергенций: маркеры на графике и таблица истории под ним.
  // Включён по умолчанию — раньше он показывался всегда, и у тех, кто уже
  // пользуется страницей, после обновления ничего не должно пропасть.
  // Выключенный сканер не только прячется, но и не опрашивает API.
  const [showDivergence, setShowDivergence] = useState(true);
  const toggleDivergence = useCallback(() => setShowDivergence((v) => !v), []);

  const [divLoading, setDivLoading] = useState(false);
  const [divError, setDivError] = useState<string | null>(null);

  // Панель графика переживает перезагрузку: инструмент, таймфрейм, сессии и
  // профиль объёма лежат в localStorage (см. lib/chartPrefs.ts). До того как
  // они прочитаны, данные не грузим — иначе первый запрос уходит за дефолтным
  // EUR/USD 1h, и человек видит чужой график, который через миг сменится.
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    const saved = readChartPrefs(PREFS_KEY);
    // Раньше сессии и профиль объёма лежали в отдельных ключах — переносим их
    // в общую запись, чтобы у тех, кто уже что-то включил, ничего не слетело.
    if (saved.sessions === undefined && saved.showVpOverlay === undefined) {
      try {
        const legacySessions = localStorage.getItem("forex.sessions");
        if (legacySessions !== null) saved.sessions = legacySessions.split(",");
        const legacyVp = localStorage.getItem("forex.showVpOverlay");
        if (legacyVp !== null) saved.showVpOverlay = legacyVp === "1";
      } catch {
        // хранилище закрыто — просто дефолты
      }
    }
    const known = new Set<SessionId>(TRADING_SESSIONS.map((s) => s.id));
    /* eslint-disable react-hooks/set-state-in-effect -- localStorage читается только на клиенте */
    if (typeof saved.symbol === "string") setSymbol(saved.symbol);
    const savedRange = prefString(saved.range, RANGES);
    if (savedRange) setRange(savedRange);
    if (Array.isArray(saved.sessions)) {
      setSessionIds(saved.sessions.filter((v): v is SessionId => known.has(v as SessionId)));
    }
    if (typeof saved.showVpOverlay === "boolean") setShowVpOverlay(saved.showVpOverlay);
    if (typeof saved.showDivergence === "boolean") setShowDivergence(saved.showDivergence);
    setHydrated(true);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    writeChartPrefs(PREFS_KEY, { symbol, range, sessions: sessionIds, showVpOverlay, showDivergence });
  }, [hydrated, symbol, range, sessionIds, showVpOverlay, showDivergence]);

  // Drawing tools / pan / zoom — same feature set as /dashboard/orderflow
  const [drawings, setDrawings] = useState<DrawingRow[]>([]);
  const [showDrawings, setShowDrawings] = useState(true);
  const [activeTool, setActiveTool] = useState<DrawingToolType | null>(null);
  const [drawingPoints, setDrawingPoints] = useState<DrawingPoint[]>([]);
  const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(null);
  const [showDrawingEditor, setShowDrawingEditor] = useState(false);
  const [magnet, setMagnet] = useState(true);
  const [drawingsLocked, setDrawingsLocked] = useState(false);
  const [canUndoMove, setCanUndoMove] = useState(false);
  const lastMovedDrawingRef = useRef<{ id: string; points: DrawingPoint[] } | null>(null);

  // Разворот свечного графика на весь экран (та же кнопка на /dashboard/orderflow
  // и /dashboard/liqmap).
  const { ref: fsRef, active: fsActive, toggle: fsToggle } = useFullscreen<HTMLDivElement>();
  // Пока график открыт, монитор не гаснет (см. lib/useWakeLock.ts).
  useWakeLock();

  // Canvas refs — identical rendering pipeline to /dashboard/orderflow (src/lib/candlestickChart.ts)
  const candleCanvasRef = useRef<HTMLCanvasElement>(null);
  const ruler = useRef<RulerHandle>(null);
  const deltaCanvasRef = useRef<HTMLCanvasElement>(null);
  const baCanvasRef = useRef<HTMLCanvasElement>(null);

  // Общий Candle из candlestickChart намеренно без объёма — графику он не
  // нужен. Здесь объём нужен профилю по видимому окну, поэтому носим его
  // рядом: drawCandlesticks такой массив принимает как обычный Candle[].
  const tailCandles: FxCandle[] = useMemo(
    () => (data?.candles ?? []).map((c) => ({ t: parseTime(c.t), o: c.o, h: c.h, l: c.l, c: c.c, v: c.v ?? 0 })),
    [data],
  );

  // Дозагрузка истории свечей "влево" (см. LAZY_HISTORY_PLAN.md, тот же
  // паттерн, что и на /dashboard/orderflow). historyRef — старые свечи,
  // догруженные через /api/forex/history, всегда старше tailCandles[0].t.
  const historyRef = useRef<FxCandle[]>([]);
  const lastResetKeyRef = useRef("");
  const chartKey = data ? `${data.symbol}|${data.range}` : "";
  const hasMoreHistoryRef = useRef(true);
  const loadingHistoryRef = useRef(false);
  const [historyVersion, setHistoryVersion] = useState(0);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const candles: FxCandle[] = useMemo(
    // Догруженная история живёт в ref намеренно: она приходит пачками при
    // прокрутке влево и держать её в state — это ре-рендер всего графика на
    // каждую пачку. Перерисовку заказывает historyVersion ниже.
    // eslint-disable-next-line react-hooks/refs -- history is intentionally out of state
    () => (lastResetKeyRef.current === chartKey && historyRef.current.length ? [...historyRef.current, ...tailCandles] : tailCandles),
    // historyVersion — не читается напрямую, нужен как повод пересчитать
    // при догрузке истории (historyRef мутируется в ref, без ре-рендера).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tailCandles, chartKey, historyVersion],
  );

  // Ось времени со сжатием выходных: форекс не торгуется с вечера пятницы до
  // утра понедельника, и на линейной оси каждые выходные — пустая полоса
  // шириной в треть недели (см. buildTimeAxis).
  //
  // Считается лениво и кэшируется по идентичности массива свечей: строить её
  // заново на каждый кадр пана/зума незачем, а держать в useMemo нельзя —
  // candles сами выведены из historyRef, и обращение к ним в теле рендера
  // ловит react-hooks/refs.
  const axisCacheRef = useRef<{ candles: FxCandle[]; step: number; axis: TimeAxis } | null>(null);
  const getTimeAxis = useCallback((): TimeAxis => {
    const cached = axisCacheRef.current;
    if (cached && cached.candles === candles && cached.step === candleStep) return cached.axis;
    const axis = buildTimeAxis(candles, candleStep);
    axisCacheRef.current = { candles, step: candleStep, axis };
    return axis;
  }, [candles, candleStep]);

  const loadMoreHistory = useCallback(async () => {
    if (loadingHistoryRef.current || !hasMoreHistoryRef.current || !data) return;
    if (data.symbol !== symbol || data.range !== range) return;
    const before = historyRef.current[0]?.t ?? tailCandles[0]?.t ?? data.from;
    loadingHistoryRef.current = true;
    setLoadingHistory(true);
    try {
      const p = new URLSearchParams({ symbol, range, before: String(before), limit: "500" });
      const res = await fetch(`/api/forex/history?${p}`);
      if (chartKey !== lastResetKeyRef.current) return;
      if (!res.ok) { hasMoreHistoryRef.current = false; return; }
      const d = await res.json() as {
        candles: { t: string; o: number; h: number; l: number; c: number; v?: number }[];
        hasMore: boolean;
      };
      if (chartKey !== lastResetKeyRef.current) return;
      const newCandles = (d.candles ?? []).map((c) => ({ t: parseTime(c.t), o: c.o, h: c.h, l: c.l, c: c.c, v: c.v ?? 0 }));
      if (newCandles.length === 0) { hasMoreHistoryRef.current = false; return; }
      // Обрезка — в lib/chartHistory.ts. Прежняя оставляла ХВОСТ массива, то
      // есть самые новые свечи, а догруженные старые встают в начало: каждая
      // догрузка выбрасывалась тем же вызовом, который её принёс. Вдобавок
      // hasMore при этом взводился обратно в true, и запросы уходили по кругу.
      const merged = appendOlderHistory(newCandles, historyRef.current);
      hasMoreHistoryRef.current = d.hasMore;
      historyRef.current = merged;
      setHistoryVersion((v) => v + 1);
    } catch {
      // тихая ошибка — следующий триггер (pan/zoom) попробует снова
    } finally {
      loadingHistoryRef.current = false;
      setLoadingHistory(false);
    }
  }, [data, symbol, range, chartKey, tailCandles]);

  // ─── Load pairs ───────────────────────────────────────────────────────

  useEffect(() => {
    fetch("/api/forex/meta")
      .then(r => r.ok ? r.json() : null)
      .then(d => {
        if (d?.pairs) {
          const syms = d.pairs.map((p: { symbol: string }) => p.symbol);
          setPairs(syms);
          setSymbol(prev => syms.includes(prev) ? prev : syms[0]);
        }
      })
      .catch(() => {});
  }, []);

  // ─── Load main data ──────────────────────────────────────────────────

  // ─── Load / save drawings ─────────────────────────────────────────────

  const loadDrawings = useCallback(async () => {
    try {
      const res = await fetch(`/api/forex/drawings?symbol=${encodeURIComponent(symbol)}`);
      if (!res.ok) return;
      const d = await res.json();
      setDrawings(d.drawings ?? []);
    } catch (err) {
      console.error("[forex drawings] load error:", err);
    }
  }, [symbol]);

  useEffect(() => {
    if (!hydrated) return;
    loadDrawings();
  }, [loadDrawings, hydrated]);

  const saveDrawing = useCallback(async (toolType: DrawingToolType, pts: DrawingPoint[]) => {
    try {
      const res = await fetch("/api/forex/drawings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ symbol, toolType, points: pts }),
      });
      if (!res.ok) return;
      const d = await res.json();
      if (d.drawing) setDrawings(prev => [...prev, d.drawing]);
    } catch (err) {
      console.error("[forex drawings] save error:", err);
    }
  }, [symbol]);

  const updateDrawingApi = useCallback(async (id: string, pts: DrawingPoint[]) => {
    try {
      const res = await fetch(`/api/forex/drawings?id=${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ points: pts }),
      });
      if (!res.ok) return;
      const d = await res.json();
      if (d.drawing) {
        setDrawings(prev => prev.map(drawing => drawing.id === id ? { ...drawing, points: d.drawing.points } : drawing));
      }
    } catch (err) {
      console.error("[forex drawings] update error:", err);
    }
  }, []);

  // Запоминаем геометрию рисунка ДО перетаскивания/ресайза — позволяет
  // "отменить последнее перемещение" одной кнопкой (см. /dashboard/orderflow).
  const handleDrawingMoved = useCallback((id: string, previousPoints: DrawingPoint[]) => {
    lastMovedDrawingRef.current = { id, points: previousPoints };
    setCanUndoMove(true);
  }, []);

  const handleUndoMove = useCallback(() => {
    const last = lastMovedDrawingRef.current;
    if (!last) return;
    lastMovedDrawingRef.current = null;
    setCanUndoMove(false);
    void updateDrawingApi(last.id, last.points);
  }, [updateDrawingApi]);

  const deleteDrawingById = useCallback(async (id: string) => {
    try {
      const res = await fetch(`/api/forex/drawings?id=${id}`, { method: "DELETE" });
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
      console.error("[forex drawings] delete error:", err);
    }
  }, []);

  const handleDeleteSelectedDrawing = useCallback(() => {
    if (!selectedDrawingId) return;
    void deleteDrawingById(selectedDrawingId);
  }, [selectedDrawingId, deleteDrawingById]);

  // ─── Pan / zoom / drawing-tools interaction layer (shared with orderflow) ─

  const readout = useRef<ChartReadout>(null);
  const getProfile = useMemo(() => cacheVisibleProfile(profileFromCandles), []);
  const redrawAllRef = useRef<(click?:boolean) => void>(() => {});
  // drawDelta/drawBA не рисуют курсор/кроссхэйр — их результат зависит
  // только от data и видимого диапазона (t0/t1), поэтому чистый hover
  // (mousemove без пана/зума) не должен их перерисовывать заново.
  const deltaBaDrawnRef = useRef<{ data: unknown; t0: number; t1: number } | null>(null);
  const {
    viewRef, layoutRef, boundsRef, hoverRef, snappedRef, drawingDragRef, drawingResizeRef,
    onMove, onLeave, onDown, onUp, onDouble, onClick, onKeyDown,
  } = useChartInteractions({
    canvasRef: candleCanvasRef,
    getCandles: () => candles,
    candleStepMs: candleStep,
    getTimeAxis,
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
    updateDrawing: updateDrawingApi,
    redraw: click => redrawAllRef.current(click),
    clearInspection: () => readout.current?.clear(),
    getHasMoreHistory: () => hasMoreHistoryRef.current,
    onNeedHistory: () => { void loadMoreHistory(); },
    onDrawingMoved: handleDrawingMoved,
    onDeleteSelected: handleDeleteSelectedDrawing,
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const p = new URLSearchParams({ symbol, range, tz: timezone });
      const res = await fetch(`/api/forex?${p}`);
      if (res.ok) {
        const d = await res.json();
        setData(d);
      }
    } catch (err) {
      console.error("Forex load error:", err);
    } finally {
      setLoading(false);
    }
  }, [symbol, range, timezone]);

  useEffect(() => {
    // Ждём чтения сохранённых настроек: иначе первый запрос уходит за
    // дефолтным EUR/USD 1h, а не за тем, что человек выбрал в прошлый раз.
    if (!hydrated) return;
    load();
  }, [load, hydrated]);

  // Тихое обновление данных раз в 3с — в отличие от load(), НЕ сбрасывает
  // текущий зум/пан пользователя (viewRef), как и на /dashboard/orderflow.
  useEffect(() => {
    let cancelled = false;
    const iv = setInterval(async () => {
      // Не долбим бэкенд, пока вкладка свёрнута/не активна — незачем.
      if (document.hidden) return;
      try {
        const p = new URLSearchParams({ symbol, range, tz: timezone });
        const res = await fetch(`/api/forex?${p}`);
        if (!res.ok || cancelled) return;
        const d = await res.json();
        setData(d);
      } catch {
        // тихо
      }
    }, 3000);
    return () => {
      cancelled = true;
      clearInterval(iv);
    };
  }, [symbol, range, timezone]);


  // ─── Load volume profile ─────────────────────────────────────────────

/**
 * Шаг ценового бина: /api/forex/volume-profile его не отдаёт, а наложению на
 * график он нужен — из него считается высота столбика.
 *
 * Берём минимальное расстояние между соседними уровнями: бины лежат на
 * равномерной сетке, и пропуски дают кратные значения, поэтому минимум и есть
 * шаг. Раньше здесь стояла константа 0.0001 (пункт EUR/USD) — для золота с
 * шагом около доллара столбики выходили в тысячи раз тоньше нужного.
 */
function inferBinSize(levels: { price: number }[]): number {
  if (levels.length < 2) return levels.length === 1 ? Math.max(levels[0].price * 1e-4, 1e-8) : 1e-4;
  const prices = levels.map((l) => l.price).sort((a, b) => a - b);
  let min = Infinity;
  for (let i = 1; i < prices.length; i++) {
    const d = prices[i] - prices[i - 1];
    if (d > 0 && d < min) min = d;
  }
  return Number.isFinite(min) ? min : Math.max(prices[0] * 1e-4, 1e-8);
}


  // background=true — фоновый live-опрос (см. интервал ниже): не дёргаем
  // индикатор loading/skeleton, иначе карточка "мигает"/"прыгает" каждые
  // 15с даже когда данные почти не изменились.
  const loadVolumeProfile = useCallback(async (alive: () => boolean, background = false) => {
    if (!background) setVpLoading(true);
    setVpError(null);
    try {
      const r = await fetch(`/api/forex/volume-profile?symbol=${symbol}&period=${range}`);
      const d = r.ok ? await r.json() : null;
      if (!alive()) return;
      if (!d) { setVpError(t("fx.vpFailed")); return; }
      const rawLevels = (d.levels ?? []) as { price: number; volume: number }[];
      setVpData({
        poc: d.poc?.price ?? 0,
        vah: d.valueArea?.high ?? 0,
        val: d.valueArea?.low ?? 0,
        levels: rawLevels.map((l) => ({
          price: l.price,
          volume: l.volume,
          isPoc: d.poc?.price === l.price,
          isVa: l.price >= (d.valueArea?.low ?? 0) && l.price <= (d.valueArea?.high ?? 0),
          pct: d.poc?.volume ? (l.volume / d.poc.volume) * 100 : 0,
        })),
        totalVolume: rawLevels.reduce((s, l) => s + l.volume, 0),
        pocVolume: d.poc?.volume ?? 0,
        valueAreaVolume: rawLevels
          .filter((l) => l.price >= (d.valueArea?.low ?? 0) && l.price <= (d.valueArea?.high ?? 0))
          .reduce((s, l) => s + l.volume, 0),
        // Доля, а не проценты: панель домножает на 100 (было 70 → «7000%»).
        valueAreaPct: 0.7,
        binSize: inferBinSize(rawLevels),
      });
      setVpError(null);
    } catch {
      if (alive()) setVpError(t("auth.networkError"));
    } finally {
      if (alive()) setVpLoading(false);
    }
  }, [symbol, range, t]);

  useEffect(() => {
    if (!hydrated) return;
    let alive = true;
    loadVolumeProfile(() => alive);
    return () => { alive = false; };
  }, [loadVolumeProfile, hydrated]);

  // ─── Load imbalance ──────────────────────────────────────────────────

  const loadImbalance = useCallback(async (alive: () => boolean, background = false) => {
    if (!background) setImbLoading(true);
    setImbError(null);
    try {
      const r = await fetch(`/api/forex/imbalance?symbol=${symbol}&period=${range}`);
      const d = r.ok ? await r.json() : null;
      if (!alive()) return;
      if (!d) { setImbError(t("fx.imbFailed")); return; }
      const series = d.series ?? [];
      setImbData({
        times: series.map((s: { t: number }) => s.t),
        ratio: series.map((s: { ratio: number }) => s.ratio),
        fullBid: series.map((s: { bidVol: number }) => s.bidVol),
        fullAsk: series.map((s: { askVol: number }) => s.askVol),
        nearBid: series.map((s: { bidVol: number }) => s.bidVol),
        nearAsk: series.map((s: { askVol: number }) => s.askVol),
        alerts: d.current && Math.abs(d.current.ratio) > 0.3
          ? [{
              t: series[series.length - 1]?.t ?? Date.now(),
              type: d.current.ratio > 0 ? "high_imbalance" as const : "low_imbalance" as const,
              value: d.current.ratio,
              message: d.current.ratio > 0 ? "Ask dominance" : "Bid dominance",
            }]
          : [],
      });
      setImbError(null);
    } catch {
      if (alive()) setImbError(t("auth.networkError"));
    } finally {
      if (alive()) setImbLoading(false);
    }
  }, [symbol, range, t]);

  useEffect(() => {
    if (!hydrated) return;
    let alive = true;
    loadImbalance(() => alive);
    return () => { alive = false; };
  }, [loadImbalance, hydrated]);

  // ─── Load divergence ─────────────────────────────────────────────────

  const loadDivergence = useCallback(async (alive: () => boolean, background = false) => {
    if (!background) setDivLoading(true);
    setDivError(null);
    try {
      const r = await fetch(`/api/forex/divergence?symbol=${symbol}&period=${range}`);
      const d = r.ok ? await r.json() : null;
      if (!alive()) return;
      if (!d) { setDivError(t("fx.divFailed")); return; }
      // API уже отдаёт форму, совпадающую с DivergenceSignal — тем же типом
      // пользуется общий компонент DivergenceHistory на orderflow и forex.
      setDivSignals(d.signals ?? []);
      setDivError(null);
    } catch {
      if (alive()) setDivError(t("auth.networkError"));
    } finally {
      if (alive()) setDivLoading(false);
    }
  }, [symbol, range, t]);

  useEffect(() => {
    if (!hydrated) return;
    if (!showDivergence) {
      // Старые маркеры не должны всплыть при следующем включении на другом
      // инструменте — при включении список загрузится заново.
      setDivSignals([]); // eslint-disable-line react-hooks/set-state-in-effect
      return;
    }
    let alive = true;
    loadDivergence(() => alive);
    return () => { alive = false; };
  }, [loadDivergence, hydrated, showDivergence]);

  // Тихое обновление Volume Profile / Imbalance / Divergence раз в 15с —
  // раньше грузились один раз при смене symbol/range и не обновлялись,
  // хотя сами свечи на этой странице живые всегда (см. интервал выше).
  // Реже, чем свечи (3с): это более тяжёлые агрегации, нет тумблера LIVE на
  // форекс-странице — в отличие от /dashboard/orderflow, тут опрос идёт
  // всегда, без возможности выключить.
  useEffect(() => {
    let alive = true;
    const iv = setInterval(() => {
      if (document.hidden) return;
      loadVolumeProfile(() => alive, true);
      loadImbalance(() => alive, true);
      if (showDivergence) loadDivergence(() => alive, true);
    }, 15000);
    return () => {
      alive = false;
      clearInterval(iv);
    };
  }, [loadVolumeProfile, loadImbalance, loadDivergence, showDivergence]);


  // ─── Draw candle chart — same primitives as /dashboard/orderflow ─────

  const draw = useCallback((click = false) => {
    const cv = candleCanvasRef.current;
    if (!cv || !data) return;
    const dpr = window.devicePixelRatio || 1;
    const W = cv.clientWidth;
    const H = cv.clientHeight;
    if (cv.width !== Math.round(W * dpr)) cv.width = Math.round(W * dpr);
    if (cv.height !== Math.round(H * dpr)) cv.height = Math.round(H * dpr);
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = CHART_COLORS.bg;
    ctx.fillRect(0, 0, W, H);

    if (candles.length === 0) {
      ruler.current?.project(null);
      ctx.fillStyle = CHART_COLORS.axisText;
      ctx.font = "14px system-ui";
      ctx.textAlign = "center";
      ctx.fillText(t("fx.empty"), W / 2, H / 2);
      ctx.textAlign = "left";
      return;
    }

    ctx.save();
    const layout = computePlotLayout(W, H);
    const { plotX, plotW, plotH } = layout;
    layoutRef.current = { plotX, plotW, plotH };
    const timeAxis = getTimeAxis();

    // fullT0 расширяется влево по мере догрузки истории (historyRef) — иначе
    // pan/zoom клэмпились бы по исходному окну data.from (см. LAZY_HISTORY_PLAN.md).
    const fullT0 = candles.length ? Math.min(data.from, candles[0].t) : data.from;
    const fullT1 = data.to;
    let fYMin = candles[0].l;
    let fYMax = candles[0].h;
    for (const k of candles) {
      if (k.l < fYMin) fYMin = k.l;
      if (k.h > fYMax) fYMax = k.h;
    }
    boundsRef.current = { t0: fullT0, t1: fullT1, y0: fYMin, y1: fYMax, step: candleStep };
    if (!viewRef.current) {
      const visible = VISIBLE_CANDLES[chartRange] ?? DEFAULT_VISIBLE;
      viewRef.current = computeInitialView(candles, fullT0, fullT1, visible, timeAxis, candleStep);
    }
    const v = viewRef.current;
    const { t0, t1, y0: yMin, y1: yMax } = v;
    // xspan здесь — ширина окна в «торговом» времени: её ждут и drawCandlesticks
    // (считает ширину тела свечи), и обратный пересчёт X → время под курсором.
    const { sx, invX, cspan: xspan } = makeTimeProjection(timeAxis, t0, t1, plotX, plotW);
    ruler.current?.project({
      bars: candles, width: W, height: H, left: plotX, right: plotX + plotW, top: 0, bottom: plotH,
      min: yMin, max: yMax, step: candleStep, x: i => sx(candles[i].t + candleStep / 2),
    });
    const yspan = yMax - yMin || 1;
    const sy = (p: number) => plotH - ((p - yMin) / yspan) * plotH;

    drawPriceGrid(ctx, layout, yMin, yMax, sy);
    drawTimeGrid(ctx, layout, t0, t1, timezone, sx, timeAxis);

    ctx.save();
    ctx.beginPath();
    ctx.rect(plotX, 0, plotW, plotH);
    ctx.clip();
    // Профиль объёма — ПОД свечами: это фон с уровнями, свечи поверх него
    // должны читаться без напряжения. Считается по видимому окну (t0..t1), а
    // не берётся из панели: панель показывает фиксированный период, и на
    // графике её профиль означал бы не то, что видит пользователь.
    // Сессии — самый нижний слой: это фон, по которому читают, в какое время
    // рынок ходил. Окна считаются по видимому диапазону, поэтому при зуме их
    // ровно столько, сколько влезает.
    if (sessionIds.length > 0) {
      drawSessionBoxes(ctx, sessionWindows(t0, t1, sessionIds), candles, sx, sy, layout);
    }
    const anchor = !activeTool && !click && readout.current?.anchor;
    const hov = anchor ? { mx: sx(anchor.time), my: sy(anchor.price) } : hoverRef.current;
    const profile = showVpOverlay
      ? drawVolumeProfileOverlay(ctx, sy, plotX, plotW, plotH, getProfile(candles, t0, t1), {hover:hov})
      : undefined;
    drawCandlesticks(ctx, candles, sx, sy, plotX, plotW, xspan, { bodyRatio: 0.4, stepMs: candleStep });
    if (!hasMoreHistoryRef.current && candles.length) {
      drawHistoryStartBoundary(ctx, sx(candles[0].t), layout, t("fx.historyStart"));
    }
    ctx.restore();

    // Дивергенция считается на сервере с более широким lookback, чем окно
    // реально загруженных свечей (нужен запас для поиска свингов) — метки
    // старше первой загруженной свечи фильтруем, иначе при зуме/панораме за
    // пределы загруженных данных они «висят» без свечей под собой.
    const firstCandleT = candles[0]?.t;
    const lastCandleT = candles[candles.length - 1]?.t;
    const visibleDivSignals = firstCandleT !== undefined && lastCandleT !== undefined
      ? divSignals.filter(s => s.t >= firstCandleT && s.t <= lastCandleT)
      : divSignals;
    if (showDivergence) drawDivergenceMarkers(ctx, sx, sy, plotX, plotW, plotH, visibleDivSignals);

    // Рисунки пользователя (трендовые линии, прямоугольники и т.п.)
    if (showDrawings && drawings.length) {
      const dd = drawingDragRef.current;
      if (dd) {
        const adjusted = drawings.map(d => {
          if (d.id !== dd.drawingId) return d;
          if (drawingResizeRef.current) return { ...d, points: JSON.stringify(dd.originalPoints) };
          try {
            const pts = JSON.parse(d.points) as DrawingPoint[];
            const shifted = pts.map(p => ({ t: Math.round(p.t + dd.dx), price: p.price - dd.dy }));
            return { ...d, points: JSON.stringify(shifted) };
          } catch { return d; }
        });
        drawDrawings(ctx, sx, sy, plotX, plotW, plotH, adjusted, selectedDrawingId, layout, candles);
      } else {
        drawDrawings(ctx, sx, sy, plotX, plotW, plotH, drawings, selectedDrawingId, layout, candles);
      }
    }

    // Live-preview при рисовании: от первой точки до курсора
    if (activeTool && drawingPoints.length === 1) {
      const hov = hoverRef.current;
      if (hov && hov.mx >= plotX && hov.mx <= plotX + plotW && hov.my >= 0 && hov.my <= plotH) {
        const x1 = sx(drawingPoints[0].t);
        const y1 = sy(drawingPoints[0].price);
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

    const last = candles[candles.length - 1].c;
    drawLastPriceTag(ctx, last, sy(last), layout);

    drawChartWatermarks(ctx, "", layout);

    if (hov && hov.mx >= plotX && hov.mx <= plotX + plotW && hov.my >= 0 && hov.my <= plotH) {
      let cx = hov.mx;
      let cy = hov.my;
      if (activeTool && magnet && snappedRef.current) {
        cx = sx(snappedRef.current.t);
        cy = sy(snappedRef.current.price);
      }
      drawCrosshair(ctx, cx, cy, layout);
      if (activeTool && magnet && snappedRef.current) {
        ctx.fillStyle = CHART_COLORS.accent;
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

      const ms = invX(cx);
      const priceH = yMin + (1 - cy / plotH) * yspan;
      drawPriceCrosshairTag(ctx, priceH, cy, layout);

      const cndl = candleAtTime(candles, ms, candleStep);
      // Тот же формат, что у карты ордеров и карты ликвидаций (день недели,
      // число, месяц, год, время) — раньше здесь была своя урезанная сборка
      // без года, из-за неё в подсказке было "02.09 18:00" вместо "ср, 2
      // сент. 26 г., 18:00".
      const timeLabel = fmtCrosshairLabel(cndl ? cndl.t : ms, timezone, locale);
      drawTimeCrosshairTag(ctx, timeLabel, cx, layout);

      readout.current?.update({ time:ms, price:priceH, candle:cndl, profile }, click);
    } else readout.current?.update();
    ctx.restore();
  }, [data, candles, getTimeAxis, getProfile, chartRange, candleStep, timezone, locale, t, showVpOverlay, sessionIds, showDrawings, drawings, selectedDrawingId, activeTool, drawingPoints, magnet, boundsRef, viewRef, layoutRef, hoverRef, snappedRef, drawingDragRef, drawingResizeRef, divSignals, showDivergence]);

  // ─── Draw delta/CVD — same renderer as /dashboard/orderflow ──────────

  const drawDelta = useCallback(() => {
    const cv = deltaCanvasRef.current;
    if (!cv || !data) return;
    const dpr = window.devicePixelRatio || 1;
    const W = cv.clientWidth;
    const H = cv.clientHeight;
    cv.width = Math.round(W * dpr);
    cv.height = Math.round(H * dpr);
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const t0 = viewRef.current?.t0 ?? data.from;
    const t1 = viewRef.current?.t1 ?? data.to;
    drawDeltaCvdChart(ctx, {
      W, H, t0, t1,
      times: data.delta?.map((d) => d.t) ?? [],
      delta: data.delta?.map((d) => d.delta) ?? [],
      cvd: data.cvd?.map((c) => c.cvd) ?? null,
      emptyText: t("fx.noDelta"),
      axis: getTimeAxis(),
    });
  }, [data, t, viewRef, getTimeAxis]);

  // ─── Draw B/A spread — same two-line renderer as /dashboard/orderflow ─

  const drawBA = useCallback(() => {
    const cv = baCanvasRef.current;
    if (!cv || !data) return;
    const dpr = window.devicePixelRatio || 1;
    const W = cv.clientWidth;
    const H = cv.clientHeight;
    cv.width = Math.round(W * dpr);
    cv.height = Math.round(H * dpr);
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const ba = data.ba ?? [];
    const t0 = viewRef.current?.t0 ?? data.from;
    const t1 = viewRef.current?.t1 ?? data.to;
    drawTwoLineSeries(ctx, {
      W, H, t0, t1,
      times: ba.map((b) => b.t),
      a: ba.map((b) => b.bidSum / 10000),
      b: ba.map((b) => b.askSum / 10000),
      colorA: CHART_COLORS.up,
      colorB: CHART_COLORS.down,
      labelA: "bid",
      labelB: "ask",
      title: "B/A",
      emptyText: t("fx.noBa"),
      fillBand: true,
      axis: getTimeAxis(),
    });
  }, [data, t, viewRef, getTimeAxis]);

  const redrawAll = useCallback((click = false) => {
    draw(click);
    const t0 = viewRef.current?.t0 ?? data?.from ?? 0;
    const t1 = viewRef.current?.t1 ?? data?.to ?? 0;
    const prev = deltaBaDrawnRef.current;
    if (!prev || prev.data !== data || prev.t0 !== t0 || prev.t1 !== t1) {
      drawDelta();
      drawBA();
      deltaBaDrawnRef.current = { data, t0, t1 };
    }
  }, [draw, drawDelta, drawBA, data, viewRef]);
  useEffect(() => { redrawAllRef.current = redrawAll; }, [redrawAll]);

  useEffect(() => {
    deltaBaDrawnRef.current = null;
    redrawAll();
    const onResize = () => {
      // Ширина/высота канваса могли смениться без изменения t0/t1 —
      // кэш delta/BA не заметит этого сам, форсируем перерисовку.
      deltaBaDrawnRef.current = null;
      redrawAll();
    };
    const canvas = candleCanvasRef.current;
    if (canvas && typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(() => {
        const dpr = window.devicePixelRatio || 1;
        if (canvas.width !== Math.round(canvas.clientWidth * dpr) || canvas.height !== Math.round(canvas.clientHeight * dpr)) {
          onResize();
        }
      });
      observer.observe(canvas);
      return () => observer.disconnect();
    }
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [redrawAll, theme, fsActive]);

  // При смене пары/таймфрейма старый viewRef (масштаб цены/времени) остаётся
  // от прежнего инструмента, пока не придут новые данные — если сбрасывать
  // viewRef сразу в load() (до ответа fetch), возникает окно, когда график
  // рисуется вообще без view (пусто) до следующего пересчёта. Сбрасываем и
  // форсируем перерисовку здесь — в эффекте, который гарантированно видит
  // уже применённые свежие `candles` (не нужен двойной клик, чтобы починить).
  useEffect(() => {
    if (!chartKey || chartKey === lastResetKeyRef.current) return;
    lastResetKeyRef.current = chartKey;
    viewRef.current = null;
    hoverRef.current = null;
    historyRef.current = [];
    hasMoreHistoryRef.current = true;
    setHistoryVersion((v) => v + 1);
    redrawAllRef.current();
  }, [chartKey, viewRef, hoverRef, redrawAllRef]);

  // ─── Render ──────────────────────────────────────────────────────────

  return (
    <div className="px-2 sm:px-6 py-5 w-full">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <h1 className="text-lg font-semibold flex items-center gap-2">
          <TrendingUp size={18} className="text-accent" />
          {t("fx.title")}
        </h1>
        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={symbol}
            onChange={(e) => setSymbol(e.target.value)}
            className="input-base text-xs py-1.5 px-2 cursor-pointer"
            title={t("fx.hintSymbol")}
          >
            {pairs.length > 0
              ? pairs.map((p) => <option key={p} value={p}>{p}</option>)
              : <option value="EUR/USD">EUR/USD</option>
            }
          </Select>
          <Select
            value={range}
            onChange={(e) => setRange(e.target.value)}
            className="input-base text-xs py-1.5 px-2 cursor-pointer"
            title={t("fx.hintTimeframe")}
          >
            {RANGES.map((r) => <option key={r} value={r}>{r}</option>)}
          </Select>
          <SessionPicker value={sessionIds} onToggle={toggleSession} timezone={timezone} />
          <button
            onClick={toggleVpOverlay}
            className={`inline-flex items-center gap-1.5 input-base py-1.5 px-2 text-xs transition ${showVpOverlay ? "text-accent border-accent/40" : "text-muted hover:border-border-strong"}`}
            title={t("of.hintVpOverlay")}
          >
            <span className={`h-3 w-3 rounded-sm border ${showVpOverlay ? "bg-accent border-accent" : "border-border-strong"}`} />
            {t("of.vpOverlay")}
          </button>
          <button
            onClick={toggleDivergence}
            className={`inline-flex items-center gap-1.5 input-base py-1.5 px-2 text-xs transition ${showDivergence ? "text-accent border-accent/40" : "text-muted hover:border-border-strong"}`}
            title={t("fx.hintDivergence")}
          >
            <span className={`h-3 w-3 rounded-sm border ${showDivergence ? "bg-accent border-accent" : "border-border-strong"}`} />
            {t("fx.divergence")}
          </button>
          <button
            onClick={load}
            disabled={loading}
            className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg input-base text-xs hover:border-border-strong disabled:opacity-50"
          >
            <RefreshCw size={12} className={loading ? "animate-spin" : ""} />
          </button>
        </div>
      </div>

      {/* Candle chart */}
      <div className="card p-2 relative mb-4" style={{ background: CHART_COLORS.bg }}>
        <div
          ref={fsRef}
          // relative и fixed вместе оставлять нельзя: в CSS Tailwind правило
          // .relative идёт ПОСЛЕ .fixed и выигрывает, поэтому разворот
          // оверлеем (там, где нативный Fullscreen API недоступен — Safari на
          // iPhone) складывал блок в полоску вместо окна на весь экран.
          className={clsx("flex flex-col", fsActive ? "fixed inset-0 z-50 bg-bg p-2" : "relative")}
        >
          <ChartHeader key={chartKey} ref={readout} symbol={data?.symbol ?? symbol} interval={chartRange}
            last={tailCandles.at(-1)} showProfile={showVpOverlay} onLeave={onLeave}
            fullscreen={<FullscreenButton active={fsActive} onToggle={fsToggle}/>}/>
          <div className={clsx("relative", fsActive && "min-h-0 flex-1")}>
            {/* Внутри разворачиваемого блока: нативный фуллскрин рисует только
                его поддерево, снаружи меню было бы не видно. */}
            {showDrawingEditor && selectedDrawingId && (() => {
              const d = drawings.find(dd => dd.id === selectedDrawingId);
              if (!d) return null;
              return (
                <DrawingEditor
                  drawing={d}
                  apiBase="/api/forex/drawings"
                  onPatched={(id, p) => setDrawings(prev => prev.map(dd => dd.id === id ? { ...dd, ...p } : dd))}
                  onDelete={(id) => void deleteDrawingById(id)}
                  onClose={() => { setSelectedDrawingId(null); setShowDrawingEditor(false); }}
                />
              );
            })()}
            <DrawingToolbar
              overlay
              activeTool={activeTool}
              onSelectTool={setActiveTool}
              magnet={magnet}
              onToggleMagnet={() => setMagnet(v => !v)}
              showDrawings={showDrawings}
              onToggleShowDrawings={() => setShowDrawings(v => !v)}
              locked={drawingsLocked}
              onToggleLocked={() => setDrawingsLocked(v => !v)}
              canUndoMove={canUndoMove}
              onUndoMove={handleUndoMove}
              /* Таймфреймы — только в фуллскрине: в обычном режиме над графиком
                 виден селект в шапке, дублировать его незачем. */
              timeframes={fsActive ? RANGES : undefined}
              activeTimeframe={range}
              onSelectTimeframe={setRange}
            />
            <canvas
              ref={candleCanvasRef}
              aria-label={(data?.symbol ?? symbol) + " · " + chartRange}
              tabIndex={0}
              className="w-full cursor-crosshair"
              style={{ height: fsActive ? "100%" : "min(72vh, 720px)" }}
              onMouseMove={onMove}
              onMouseLeave={onLeave}
              onMouseDown={onDown}
              onMouseUp={onUp}
              onClick={onClick}
              onKeyDown={onKeyDown}
              onDoubleClick={onDouble}
            />
            <ChartRuler key={chartKey} ref={ruler} target={candleCanvasRef} locale={locale} onStart={onLeave} />
            {loadingHistory && (
              <div className="absolute left-2 top-2 flex items-center gap-1.5 rounded bg-background/80 px-2 py-1 text-xs text-muted-foreground">
                <RefreshCw className="h-3 w-3 animate-spin" />
                {t("fx.loadingHistory")}
              </div>
            )}
          </div>
        </div>
      </div>
      <div className="mt-1 mb-4 text-[11px] text-faint">{t("of.zoomHint")}</div>

      {/* Delta / CVD */}
      <div className="card mb-4">
        <div className="text-xs text-muted mb-1 px-2 pt-2 inline-flex items-center gap-1.5">
          {t("fx.deltaCvd")}
          <span title={t("fx.hintDeltaCvd")} className="inline-flex cursor-help">
            <HelpCircle size={12} className="text-faint shrink-0" />
          </span>
        </div>
        {data?.delta ? (
          <canvas ref={deltaCanvasRef} className="w-full h-[80px]" />
        ) : (
          <div className="px-2 py-4 text-xs text-faint">{t("fx.noDelta")}</div>
        )}
      </div>

      {/* B/A Spread */}
      <div className="card mb-4">
        <div className="text-xs text-muted mb-1 px-2 pt-2 inline-flex items-center gap-1.5">
          {t("fx.bidAsk")}
          <span title={t("fx.hintBidAsk")} className="inline-flex cursor-help">
            <HelpCircle size={12} className="text-faint shrink-0" />
          </span>
        </div>
        {data?.ba ? (
          <canvas ref={baCanvasRef} className="w-full h-[80px]" />
        ) : (
          <div className="px-2 py-4 text-xs text-faint">{t("fx.noBa")}</div>
        )}
      </div>

      {/* Bottom panels — компоненты сами рисуют свою карточку и заголовок
          (как на /dashboard/orderflow) — не оборачиваем их ещё в один .card
          (двойной контур) и не ставим в общую grid-строку (VolumeProfile и
          ImbalanceHeatmap разной высоты — внутри ImbalanceHeatmap фиксированная
          высота графика, растянутая ячейка grid оставляла бы под ним пустоту). */}
      <VolumeProfile symbol={symbol} data={vpData} loading={vpLoading} error={vpError} />
      <ImbalanceHeatmap data={imbData} loading={imbLoading} error={imbError} />
      {showDivergence && <DivergenceHistory signals={divSignals} loading={divLoading} error={divError} />}
    </div>
  );
}
