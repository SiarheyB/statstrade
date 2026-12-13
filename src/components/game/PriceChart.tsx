"use client";

// Canvas-график игрового терминала. Переиспользует примитивы
// src/lib/candlestickChart.ts (свечи, сетка, crosshair, бирки цены), а НЕ
// TradingView lightweight-charts из спеки (ADJUSTED FROM SPEC, раздел 0 п.6):
// свой canvas-движок в проекте уже есть.
//
// Что здесь СВОЁ и почему:
//
// 1. Окно просмотра имеет два состояния: null = «следим за рынком» (окно
//    едет за последней свечой) и заданное = «пользователь сам увёл график».
//    Любое взаимодействие сначала материализует текущее окно и только потом
//    его двигает — иначе на живом графике (перерисовка 4 раза в секунду)
//    зум и панорама молча не работали, как было в первой версии.
// 2. Масштаб тянется ЗА ОСИ, как в биржевых терминалах: потянул вверх по
//    правой шкале — свечи растянулись по вертикали, потянул вбок по нижней —
//    график сжался или растянулся по времени. Плюс колесо (над полем — только
//    время, над шкалой цены — только цена) и перетаскивание по полю (панорама).
// 3. Пустая полоса слева убрана: computePlotLayout() резервирует под ценовую
//    шкалу 76px СЛЕВА (это нужно другим страницам проекта), а подписи цен
//    рисуются справа.
// 4. Свеча равна минуте реального времени; более крупные таймфреймы
//    собираются из минуток агрегацией (aggregateCandles).
// 5. Объём, скользящие средние, RSI и разметка (трендовая, уровень,
//    прямоугольник) — здесь же: игроку нужен один инструмент анализа, а не
//    вкладка настроек.
//
// Слушатели мыши/колеса навешаны ОДИН раз (эффект без зависимостей) и не
// перевешиваются на каждый тик игры — иначе драг рвался бы посреди
// перетаскивания. Функция отрисовки живёт в redrawRef.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  Eraser,
  Magnet,
  Maximize2,
  Minus,
  Minus as LevelIcon,
  MousePointer2,
  MoveVertical,
  Plus,
  Radio,
  Square,
  TrendingUp,
} from "lucide-react";
import {
  CHART_COLORS,
  setChartTheme,
  drawCandlesticks,
  drawCrosshair,
  drawLastPriceTag,
  drawPriceCrosshairTag,
  drawPriceGrid,
  drawTimeCrosshairTag,
  drawTooltipBox,
  fmtPriceLabel,
  PADR,
  type Candle as ChartCandle,
  type PlotLayout,
} from "@/lib/candlestickChart";
import { useTheme } from "@/components/ThemeProvider";
import { ema, rsi, sma } from "@/engine/market/indicators";
import type { AssetClass, GameDrawing, GameDrawingKind, Position } from "@/engine/entities/types";
import { levelAmount } from "@/engine/economy/pnlCalculator";
import { fmtUsd } from "@/lib/format";
import { isMarketOpen, nextOpen } from "@/lib/game/schedule";
import { useMarketClock } from "@/lib/game/useMarketClock";
import { useLiveTick } from "@/lib/game/useLiveTick";
import assetsData from "@/data/assets.json";
import { readTerminalPrefs, saveView, viewKey, writeTerminalPrefs } from "@/lib/game/terminalPrefs";
import { loadCandles, type CandleLoad } from "@/lib/game/worldClient";
import Hint from "./Hint";
import { useI18n } from "@/lib/i18n/provider";

type Bar = ChartCandle & { v: number };

// Сортируем защитно: проекция времени и drawCandlesticks предполагают строго
// возрастающий порядок и молча рисуют мусор, если это не так.
function sortBars(bars: Bar[]): Bar[] {
  return [...bars].sort((a, b) => a.t - b.t);
}

/** Почему графика нет: лимит частоты, сбой запроса или всё в порядке. */
export type ChartLoadError = "rateLimited" | "failed" | null;

/**
 * Ряд после очередного опроса.
 *
 * Неудачный запрос НЕ стирает уже нарисованные свечи. Раньше любой сбой
 * (429, 500, обрыв) превращался в пустой массив, и один неудачный опрос
 * посреди игры очищал график до следующего — на часовом таймфрейме это
 * целая минута надписи «Копим данные», хотя история на месте.
 */
export function barsAfterLoad(prev: Bar[], res: CandleLoad): Bar[] {
  if (!res.ok) return prev;
  return res.candles.map((c) => ({ t: c.t, o: c.o, h: c.h, l: c.l, c: c.c, v: c.v }));
}

export function loadErrorOf(res: CandleLoad): ChartLoadError {
  if (res.ok) return null;
  return res.status === 429 ? "rateLimited" : "failed";
}

// Сколько ждать повтора, если графика ещё нет вовсе: штатный опрос на
// часовом таймфрейме раз в минуту, и столько смотреть на пустое поле нельзя.
const EMPTY_RETRY_MS = 5_000;

/**
 * Маркер сделки — кружок со стрелкой внутри (вход/частичное закрытие/выход),
 * как в MT5: не сливается со свечой на любом фоне, и по одной картинке видно
 * направление (вверх — long/покупка, вниз — short/продажа), а не только по
 * цвету, который на светлой и тёмной теме читается по-разному.
 */
function drawTradeMarker(ctx: CanvasRenderingContext2D, x: number, y: number, up: boolean, color: string): void {
  const r = 8;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#fff";
  const s = 4;
  ctx.beginPath();
  if (up) {
    ctx.moveTo(x, y - s);
    ctx.lineTo(x - s, y + s);
    ctx.lineTo(x + s, y + s);
  } else {
    ctx.moveTo(x, y + s);
    ctx.lineTo(x - s, y - s);
    ctx.lineTo(x + s, y - s);
  }
  ctx.closePath();
  ctx.fill();
}

// Окно просмотра задаётся НОМЕРАМИ СВЕЧЕЙ, а не временем.
//
// Ось по календарному времени выглядела сломанной: с расписанием торгов
// ночи и выходные — это часы без свечей, и в окно «260 баров по часу»
// попадало 63 бара, а остальные две трети экрана были пустотой. Настоящие
// терминалы поэтому и рисуют по свечам: закрытое время на оси места не
// занимает, а свечи стоят ровно, с одинаковым шагом.
type View = { i0: number; i1: number; y0: number; y1: number };

/** Дробный номер свечи для момента времени. */
export function slotOf(bars: ChartCandle[], stepMs: number, ms: number): number {
  const n = bars.length;
  if (n === 0) return 0;
  if (ms <= bars[0].t) return (ms - bars[0].t) / stepMs;
  if (ms >= bars[n - 1].t) return n - 1 + (ms - bars[n - 1].t) / stepMs;
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].t <= ms) lo = mid;
    else hi = mid;
  }
  // Внутри свечи — доля; в разрыве между свечами (ночь, выходные) доля
  // упирается в единицу: перерыв сжимается в стык двух соседних баров.
  return lo + Math.min(1, (ms - bars[lo].t) / stepMs);
}

/** Обратное преобразование: момент времени по дробному номеру свечи. */
export function timeOfSlot(bars: ChartCandle[], stepMs: number, slot: number): number {
  const n = bars.length;
  if (n === 0) return slot * stepMs;
  if (slot <= 0) return bars[0].t + slot * stepMs;
  if (slot >= n - 1) return bars[n - 1].t + (slot - (n - 1)) * stepMs;
  const i = Math.floor(slot);
  return bars[i].t + (slot - i) * stepMs;
}
/**
 * Магнит: притянуть точку к хаю или лою ближайшей свечи.
 *
 * Уровень, поставленный «на глаз», почти всегда оказывается на пиксель ниже
 * хая — и потом непонятно, почему цена его «не достала». Тот же магнит стоит
 * на форексе и карте ордеров (lib/useChartInteractions.ts), но там ось
 * календарная, а здесь — номера свечей, поэтому ближайший бар ищется по
 * слоту, а не поиском по времени.
 *
 * Порог по цене — доля высоты свечи: у спокойного бара притягивает только
 * вплотную, у длинного — с приличного расстояния, и это правильно: важна не
 * абсолютная разница в долларах, а «целился ли человек в этот край».
 *
 * Порог МЕНЬШЕ, чем на форексе (там 0.6): при 0.6 середина свечи ближе к
 * краю, чем порог, и магнит утягивал бы к экстремуму даже уровень, честно
 * поставленный по телу. Треть высоты оставляет середину свободной.
 */
export const MAGNET_PRICE_THRESHOLD = 0.35;

export function snapToBar(
  bars: ChartCandle[],
  slot: number,
  price: number,
  magnet: boolean,
): { slot: number; price: number } {
  if (!magnet || bars.length === 0) return { slot, price };
  const index = Math.max(0, Math.min(bars.length - 1, Math.round(slot)));
  // Дальше половины свечи от центра бара не притягиваем: иначе точка,
  // поставленная между свечами, прыгала бы к соседней без спроса.
  if (Math.abs(slot - index) > 0.5) return { slot, price };
  const bar = bars[index];
  const range = bar.h - bar.l || Math.abs(bar.c) * 0.001 || 1;
  const threshold = range * MAGNET_PRICE_THRESHOLD;
  const toHigh = Math.abs(price - bar.h);
  const toLow = Math.abs(price - bar.l);
  if (toHigh > threshold && toLow > threshold) return { slot: index, price };
  return { slot: index, price: toHigh <= toLow ? bar.h : bar.l };
}

type Tool = "cursor" | "trend" | "level" | "ray" | "rect" | "vline" | "erase";
type DragMode = "pan" | "scaleY" | "scaleX" | "draw" | "sl" | "tp";

// Набор таймфреймов зависит от стиля: скальперу дневной график не нужен, а
// инвестору минутный бесполезен. Раньше список был один на всех, и в
// дейтрейдинге не было ни дневного, ни недельного — «проанализировать день»
// было нечем.
export const TF_BY_STYLE: Record<string, string[]> = {
  scalping: ["1m", "5m", "15m", "1h"],
  day: ["1m", "5m", "15m", "1h", "4h", "1d"],
  swing: ["15m", "1h", "4h", "1d", "1w"],
  investing: ["1h", "4h", "1d", "1w", "1M"],
};
export const DEFAULT_TF_BY_STYLE: Record<string, string> = {
  scalping: "1m",
  day: "5m",
  swing: "1h",
  investing: "1d",
};

/**
 * Подпись на оси времени. Игровое время идёт вровень с реальным, а свечи
 * приходят с сервера с настоящими метками — поэтому и подписи настоящие:
 * внутри дня часы и минуты, на дневном и выше — дата.
 */
/**
 * Подпись на оси времени.
 *
 * Дата стоит ВСЕГДА, даже на минутках. Раньше внутри дня рисовались одни
 * часы — «22:11», «23:02», — и по графику было не понять, какой это день, а
 * тем более какой день недели. С расписанием торгов это стало важно вдвойне:
 * между двумя соседними подписями может лежать ночь или целые выходные, и
 * без даты этот разрыв не виден вовсе.
 *
 * День недели короткой строкой — потому что вопрос «а это пятница или
 * понедельник?» на графике с сессиями возникает постоянно.
 */
export function fmtChartTime(ms: number, stepMs: number): string {
  const date = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  const day = `${pad(date.getDate())}.${pad(date.getMonth() + 1)}`;
  // Месяц и старше: год важнее дня недели.
  if (stepMs >= 28 * 24 * 60 * 60_000) {
    return `${date.toLocaleDateString(undefined, { month: "short" })} ${String(date.getFullYear()).slice(2)}`;
  }
  if (stepMs >= 7 * 24 * 60 * 60_000) return `${day}.${String(date.getFullYear()).slice(2)}`;
  const weekday = date.toLocaleDateString(undefined, { weekday: "short" });
  if (stepMs >= 24 * 60 * 60_000) return `${weekday} ${day}`;
  return `${weekday} ${day} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export const TF_MS: Record<string, number> = {
  "1m": 60_000,
  "5m": 5 * 60_000,
  "15m": 15 * 60_000,
  "1h": 60 * 60_000,
  "4h": 4 * 60 * 60_000,
  "1d": 24 * 60 * 60_000,
  "1w": 7 * 24 * 60 * 60_000,
  "1M": 30 * 24 * 60 * 60_000,
};

const ALL_ASSETS = assetsData as unknown as import("@/engine/entities/types").Asset[];

const TF_LABEL: Record<string, string> = {
  "1m": "1м",
  "5m": "5м",
  "15m": "15м",
  "1h": "1ч",
  "4h": "4ч",
  "1d": "1д",
  "1w": "1н",
  "1M": "1мес",
};
const DEFAULT_VISIBLE_CANDLES = 260;
const MIN_VISIBLE_CANDLES = 8;
const MAX_VISIBLE_CANDLES = 1200;
const PAD_LEFT = 6;
const PAD_BOTTOM = 26; // полоса оси времени: за неё же тянут горизонтальный масштаб
const BODY_RATIO = 0.4;
const PRICE_PADDING = 0.08;
const PRICE_ZOOM_LIMIT = 12;
const VOLUME_SHARE = 0.18; // какую долю высоты занимает гистограмма объёма
const RSI_HEIGHT = 84;
const HIT_TOLERANCE = 6; // насколько близко надо кликнуть, чтобы попасть в разметку

const TOOLS: { id: Tool; Icon: typeof MousePointer2 }[] = [
  { id: "cursor", Icon: MousePointer2 },
  { id: "trend", Icon: TrendingUp },
  { id: "level", Icon: LevelIcon },
  { id: "ray", Icon: ArrowRight },
  { id: "rect", Icon: Square },
  { id: "vline", Icon: MoveVertical },
  { id: "erase", Icon: Eraser },
];

export default function PriceChart({
  assetId,
  currentPrice,
  symbol,
  assetClass,
  style,
  candleColors,
  drawings,
  onAddDrawing,
  onRemoveDrawing,
  position,
  onSetStopLoss,
  onSetTakeProfit,
}: {
  assetId: string | undefined;
  currentPrice: number | undefined;
  symbol: string;
  assetClass: AssetClass | undefined;
  // Стиль торговли определяет набор таймфреймов: скальперу дневной график не
  // нужен, инвестору минутный бесполезен.
  style: string;
  candleColors?: { up: string; down: string };
  drawings: GameDrawing[];
  onAddDrawing: (drawing: GameDrawing) => void;
  onRemoveDrawing: (id: string) => void;
  // Открытая позиция по текущему активу — точка входа рисуется всегда,
  // стоп-лосс/тейк-профит можно перетаскивать прямо на графике (иначе их
  // видно только числом в тикете, и непонятно, где они относительно цены).
  position?: Position | null;
  onSetStopLoss?: (positionId: string, price: number | undefined) => void;
  onSetTakeProfit?: (positionId: string, price: number | undefined) => void;
}) {
  const { t } = useI18n();
  const { theme } = useTheme();
  // CHART_COLORS — общий мутируемый объект на весь проект (см.
  // lib/candlestickChart.ts) — без этого вызова здесь график игры оставался
  // на дефолтной тёмной палитре (белый крестик и т.п.), даже когда фон
  // страницы уже светлый: этот компонент раньше её вообще не трогал, в
  // отличие от карты ордеров/ликвидаций/форекса.
  setChartTheme(theme);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  // Расписание торгов: пока рынок закрыт, свечи не строятся, и об этом надо
  // сказать прямо — иначе замерший график читается как поломка.
  const now = useMarketClock();
  const marketOpen = assetClass && now > 0 ? isMarketOpen(assetClass, now) : true;
  const opensAt = assetClass && now > 0 && !marketOpen ? nextOpen(assetClass, now) : null;

  const timeframes = TF_BY_STYLE[style] ?? TF_BY_STYLE.day;
  const [tfState, setTf] = useState(() => DEFAULT_TF_BY_STYLE[style] ?? "5m");
  // Смена стиля меняет набор таймфреймов. Если текущий в новый набор не
  // входит, подставляем разумный по умолчанию прямо при рендере — эффект
  // здесь дал бы лишний кадр с пустым графиком.
  const tf = timeframes.includes(tfState) ? tfState : (DEFAULT_TF_BY_STYLE[style] ?? timeframes[0]);
  const [bars, setBars] = useState<Bar[]>([]);
  // Пока ряд не пришёл, поле остаётся пустым с подписью — это честнее, чем
  // показывать чужой таймфрейм и «догонять» его рывками.
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<ChartLoadError>(null);
  const [following, setFollowing] = useState(true);
  const [tool, setTool] = useState<Tool>("cursor");
  const [showMa, setShowMa] = useState(true);
  const [showVolume, setShowVolume] = useState(true);
  const [showRsi, setShowRsi] = useState(false);
  // Магнит: точка разметки прилипает к хаю или лою ближайшей свечи. Ровно то
  // же, что на форексе и карте ордеров — уровень, поставленный «на глаз», на
  // пиксель ниже хая, и потом непонятно, почему цена его «не достала».
  const [magnet, setMagnet] = useState(true);
  // Пока настройки не прочитаны, данные не грузим: эффекты первого рендера
  // видят дефолты, и без этого гейта в сеть уходит лишний запрос за чужим
  // таймфреймом, а игрок успевает увидеть не тот график (тот же приём, что
  // на форексе и карте ордеров).
  const [hydrated, setHydrated] = useState(false);

  // Чтение сохранённого — один раз, в эффекте: на сервере localStorage нет.
  useEffect(() => {
    const prefs = readTerminalPrefs();
    const savedTf = prefs.tf?.[style];
    if (savedTf && (TF_BY_STYLE[style] ?? TF_BY_STYLE.day).includes(savedTf)) setTf(savedTf);
    if (typeof prefs.showMa === "boolean") setShowMa(prefs.showMa);
    if (typeof prefs.showVolume === "boolean") setShowVolume(prefs.showVolume);
    if (typeof prefs.magnet === "boolean") setMagnet(prefs.magnet);
    if (typeof prefs.showRsi === "boolean") setShowRsi(prefs.showRsi);
    setHydrated(true);
    // Стиль в зависимостях не нужен: набор таймфреймов у нового стиля свой,
    // и подставлять в него сохранённый от старого — не то, чего ждут.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Тумблеры запоминаем сразу: их меняют редко, а лишний рендер тут не
  // рождается — запись идёт в эффекте.
  useEffect(() => {
    if (!hydrated) return;
    writeTerminalPrefs({ showMa, showVolume, showRsi, magnet });
  }, [hydrated, showMa, showVolume, showRsi, magnet]);

  useEffect(() => {
    if (!hydrated) return;
    const prefs = readTerminalPrefs();
    writeTerminalPrefs({ tf: { ...(prefs.tf ?? {}), [style]: tfState } });
  }, [hydrated, style, tfState]);

  // Последний бар растёт на глазах.
  //
  // Тик считается В БРАУЗЕРЕ тем же детерминированным путём, что на сервере
  // (см. lib/game/useLiveTick): раньше свеча ждала ответа котировок и прыгала
  // раз в несколько секунд — «минута прошла, появилась палка непонятно
  // откуда». Теперь цена идёт непрерывно, шагом в две секунды, и к закрытию
  // минуты сходится с серверной до цента, потому что это одна и та же
  // функция.
  //
  // Котировка с сервера остаётся запасным вариантом: на старших таймфреймах
  // и до загрузки сида тика нет, а показать что-то живое надо.
  const lastMinuteBar = useMemo(() => {
    if (bars.length === 0) return null;
    const last = bars[bars.length - 1];
    // Тик имеет смысл только на минутном ряду: внутри часового бара своя
    // минутка нам неизвестна.
    if ((TF_MS[tf] ?? 0) !== 60_000) return null;
    return { ts: last.t, open: last.o, high: last.h, low: last.l, close: last.c, volume: last.v };
  }, [bars, tf]);
  const tickAsset = useMemo(() => ALL_ASSETS.find((a) => a.id === assetId), [assetId]);
  const tick = useLiveTick(tickAsset, lastMinuteBar);
  const livePrice = tick ?? currentPrice;

  const liveBars = useMemo(() => {
    if (livePrice == null || bars.length === 0) return bars;
    const last = bars[bars.length - 1];
    if (last.c === livePrice) return bars;
    return [
      ...bars.slice(0, -1),
      { ...last, c: livePrice, h: Math.max(last.h, livePrice), l: Math.min(last.l, livePrice) },
    ];
  }, [bars, livePrice]);

  const candlesRef = useRef<Bar[]>(liveBars);
  const priceRef = useRef(currentPrice);
  const symbolRef = useRef(symbol);
  const tRef = useRef(t);
  const loadErrorRef = useRef<ChartLoadError>(loadError);
  const colorsRef = useRef(candleColors);
  const drawingsRef = useRef(drawings);
  const toolRef = useRef(tool);
  const addRef = useRef(onAddDrawing);
  const removeRef = useRef(onRemoveDrawing);
  const optionsRef = useRef({ showMa, showVolume, showRsi });
  const magnetRef = useRef(magnet);
  const positionRef = useRef(position);
  const setSlRef = useRef(onSetStopLoss);
  const setTpRef = useRef(onSetTakeProfit);
  // Черновик цены во время перетаскивания стоп-лосса/тейк-профита: без него
  // линия дёргалась бы обратно на старое место на каждый кадр, пока стор ещё
  // не обновился (обновление приходит из React, а мышь двигается быстрее).
  const slDraftRef = useRef<number | null>(null);
  const tpDraftRef = useRef<number | null>(null);

  const viewRef = useRef<View | null>(null);
  const layoutRef = useRef<PlotLayout | null>(null);
  const stepRef = useRef(TF_MS[tf] ?? 60_000);
  const hoverRef = useRef<{ mx: number; my: number } | null>(null);
  const dragRef = useRef<{ mode: DragMode; mx: number; my: number; startView: View } | null>(null);
  const draftRef = useRef<GameDrawing | null>(null);
  const redrawRef = useRef<() => void>(() => {});
  // Через ref, чтобы обработчики жестов не пересоздавались на каждой смене
  // инструмента или таймфрейма.
  const persistViewRef = useRef<() => void>(() => {});

  const visibleCandles = useCallback(() => candlesRef.current, []);

  const priceRange = useCallback((all: ChartCandle[], i0: number, i1: number) => {
    const from = Math.max(0, Math.floor(i0));
    const to = Math.min(all.length, Math.ceil(i1) + 1);
    const visible = all.slice(from, to);
    const forRange = visible.length > 0 ? visible : all;
    if (forRange.length === 0) return { y0: 0, y1: 1 };
    let lo = Infinity;
    let hi = -Infinity;
    for (const k of forRange) {
      lo = Math.min(lo, k.l);
      hi = Math.max(hi, k.h);
    }
    const pad = (hi - lo) * PRICE_PADDING || hi * 0.01 || 1;
    return { y0: lo - pad, y1: hi + pad };
  }, []);

  const followView = useCallback(
    (all: ChartCandle[]): View => {
      // Просить больше свечей, чем есть, нельзя: на недельном и месячном
      // таймфрейме у инструмента их полтора десятка, и окно на 260 баров
      // сжимало весь ряд в левый угол, оставляя девять десятых экрана
      // пустыми. Показываем столько, сколько есть, но не меньше минимума —
      // иначе три свечи растянулись бы во весь экран.
      const rightPad = 3; // немного места справа от текущей цены
      const wanted = Math.min(
        DEFAULT_VISIBLE_CANDLES,
        Math.max(MIN_VISIBLE_CANDLES, all.length + rightPad),
      );
      const i1 = all.length + rightPad;
      const i0 = i1 - wanted;
      return { i0, i1, ...priceRange(all, i0, i1) };
    },
    [priceRange],
  );

  const clampView = useCallback(
    (v: View): View => {
      const all = visibleCandles();
      const span = Math.min(MAX_VISIBLE_CANDLES, Math.max(MIN_VISIBLE_CANDLES, v.i1 - v.i0));
      let i0 = v.i0;
      let i1 = i0 + span;
      if (all.length > 0) {
        // За край ряда пускаем на половину окна: пустое поле справа нужно,
        // чтобы было куда рисовать разметку впереди цены.
        if (i0 < -span / 2) {
          i0 = -span / 2;
          i1 = i0 + span;
        }
        if (i1 > all.length + span / 2) {
          i1 = all.length + span / 2;
          i0 = i1 - span;
        }
      }
      const natural = priceRange(all, i0, i1);
      const naturalSpan = natural.y1 - natural.y0 || 1;
      const center = (v.y0 + v.y1) / 2;
      const pSpan = Math.min(
        naturalSpan * PRICE_ZOOM_LIMIT,
        Math.max(naturalSpan / PRICE_ZOOM_LIMIT, v.y1 - v.y0 || naturalSpan),
      );
      return { i0, i1, y0: center - pSpan / 2, y1: center + pSpan / 2 };
    },
    [priceRange, visibleCandles],
  );

  const materializeView = useCallback((): View => {
    if (viewRef.current) return viewRef.current;
    const view = followView(visibleCandles());
    viewRef.current = view;
    setFollowing(false);
    return view;
  }, [followView, visibleCandles]);

  // Кнопки «Приблизить/Отдалить» меняют только время (число видимых свечей).
  // Цену раньше растягивали тем же коэффициентом — из-за этого вход,
  // стоп-лосс и тейк-профит (это фиксированные ЦЕНЫ) при каждом клике
  // визуально «прыгали» по вертикали, хотя пользователь просил лишь
  // приблизить время. Вертикаль остаётся под отдельным жестом — тянуть
  // правую шкалу цены (см. подсказку под графиком).
  const zoomBy = useCallback(
    (factor: number) => {
      const v = materializeView();
      const iCenter = (v.i0 + v.i1) / 2;
      const iSpan = (v.i1 - v.i0) * factor;
      viewRef.current = clampView({
        i0: iCenter - iSpan / 2,
        i1: iCenter + iSpan / 2,
        y0: v.y0,
        y1: v.y1,
      });
      redrawRef.current();
    },
    [clampView, materializeView],
  );

  const resetView = useCallback(() => {
    viewRef.current = null;
    setFollowing(true);
    if (assetId) saveView(assetId, tf, null);
    redrawRef.current();
  }, [assetId, tf]);

  /**
   * Запомнить текущий масштаб.
   *
   * Вызывается по окончании жеста, а не на каждом кадре: перетаскивание
   * графика — это десятки событий в секунду, и писать в localStorage на
   * каждом из них значит подвесить главный поток ради значения, которое
   * через миллисекунду устареет.
   */
  const persistView = useCallback(() => {
    if (!assetId) return;
    const view = viewRef.current;
    saveView(assetId, tf, view ? { i0: view.i0, i1: view.i1, y0: view.y0, y1: view.y1 } : null);
  }, [assetId, tf]);

  useEffect(() => {
    persistViewRef.current = persistView;
  }, [persistView]);

  // ── Данные: свечи приходят с сервера ────────────────────────────────────
  //
  // Раньше график рисовал то, что насчитал сам браузер, — у каждого игрока
  // был свой рынок и восемь часов истории. Теперь ряд общий, лежит в базе, и
  // на длинных таймфреймах видно месяцы.
  useEffect(() => {
    if (!assetId || !hydrated) return;
    let alive = true;
    // Старый ряд убираем СРАЗУ. Иначе между кликом по таймфрейму и ответом
    // сервера график секунду рисует минутные свечи в дневном окне, потом
    // прыгает на новые данные, потом ещё раз — на пересчитанный масштаб.
    // Со стороны это читается как «страница несколько раз перезагрузилась».
    setBars([]);
    setLoading(true);
    setLoadError(null);
    // Окно просмотра тоже сбрасываем: границы, посчитанные для минуток, на
    // дневном ряду бессмысленны.
    // Восстанавливаем сохранённый масштаб для этой пары «инструмент —
    // таймфрейм». Ничего не сохранено — идём в автоматический режим.
    const saved = readTerminalPrefs().views?.[viewKey(assetId, tf)];
    viewRef.current = saved ?? null;
    setFollowing(saved == null);

    // Есть ли у этого инструмента и таймфрейма хоть что-то нарисованное.
    // Считается заново на каждую смену пары/таймфрейма — ряд при этом
    // сбрасывается выше.
    let haveBars = false;
    let pending = false;
    let retry: ReturnType<typeof setTimeout> | null = null;
    const load = async () => {
      if (pending) return;
      pending = true;
      if (retry) clearTimeout(retry);
      const res = await loadCandles(assetId, tf, 400);
      pending = false;
      if (!alive) return;
      if (res.ok) haveBars = res.candles.length >= 2;
      setBars((prev) => barsAfterLoad(prev, res));
      setLoadError(loadErrorOf(res));
      setLoading(false);
      // Графика нет и запрос сорвался — не ждём штатного опроса.
      if (!res.ok && !haveBars) {
        if (retry) clearTimeout(retry);
        retry = setTimeout(() => {
          retry = null;
          if (alive) void load();
        }, EMPTY_RETRY_MS);
      }
    };
    void load();
    // Внутридневные ряды обновляем чаще: там бар живёт минуты. На дневном и
    // выше перезапрашивать чаще раза в минуту незачем.
    const period = (TF_MS[tf] ?? 60_000) < 60 * 60 * 1000 ? 15_000 : 60_000;
    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void load();
    }, period);
    return () => {
      alive = false;
      clearInterval(timer);
      if (retry) clearTimeout(retry);
    };
  }, [assetId, tf, hydrated]);

  // ── Отрисовка ───────────────────────────────────────────────────────────
  useEffect(() => {
    candlesRef.current = liveBars;
    priceRef.current = livePrice;
    symbolRef.current = symbol;
    tRef.current = t;
    loadErrorRef.current = loadError;
    colorsRef.current = candleColors;
    drawingsRef.current = drawings;
    toolRef.current = tool;
    addRef.current = onAddDrawing;
    removeRef.current = onRemoveDrawing;
    optionsRef.current = { showMa, showVolume, showRsi };
    magnetRef.current = magnet;
    positionRef.current = position;
    setSlRef.current = onSetStopLoss;
    setTpRef.current = onSetTakeProfit;
    // Черновик сбрасывается, когда реальное значение из стора догнало то,
    // что мы временно рисовали во время перетаскивания (или позиция вовсе
    // сменилась/закрылась) — иначе после отпускания мыши линия навсегда
    // осталась бы там, где её бросили, даже если сервер её подвинул иначе.
    if (slDraftRef.current != null && position?.stopLoss === slDraftRef.current) slDraftRef.current = null;
    if (tpDraftRef.current != null && position?.takeProfit === tpDraftRef.current) tpDraftRef.current = null;
    if (!position) {
      slDraftRef.current = null;
      tpDraftRef.current = null;
    }

    const draw = () => {
      const canvas = canvasRef.current;
      const container = containerRef.current;
      if (!canvas || !container) return;
      const dpr = window.devicePixelRatio || 1;
      const W = container.clientWidth;
      const H = container.clientHeight;
      if (W === 0 || H === 0) return;
      // Запись width/height сбрасывает буфер и состояние контекста даже
      // при том же размере. Для движения курсора достаточно clearRect.
      const width = Math.round(W * dpr);
      const height = Math.round(H * dpr);
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      if (canvas.style.width !== `${W}px`) canvas.style.width = `${W}px`;
      if (canvas.style.height !== `${H}px`) canvas.style.height = `${H}px`;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);

      const rsiH = optionsRef.current.showRsi ? RSI_HEIGHT : 0;
      const layout: PlotLayout = {
        plotX: PAD_LEFT,
        plotW: Math.max(10, W - PAD_LEFT - PADR),
        plotH: H - PAD_BOTTOM - rsiH,
        W,
        H,
      };
      layoutRef.current = layout;

      const allCandles = sortBars(liveBars);
      if (allCandles.length < 2) {
        ctx.fillStyle = CHART_COLORS.axisTextWeak;
        ctx.font = "12px ui-sans-serif, system-ui";
        ctx.textAlign = "center";
        // «Копим данные» — только когда сервер ответил, а свечей и правда
        // меньше двух (бумага только что вышла на биржу). Сбой называем
        // сбоем: иначе форекс с месяцами истории выглядел «пустым».
        const err = loadErrorRef.current;
        ctx.fillText(
          tRef.current(err ? `game.chart.error.${err}` : "game.chart.loading"),
          W / 2,
          H / 2,
        );
        ctx.textAlign = "left";
        return;
      }

      // Шаг берём ИЗ ТАЙМФРЕЙМА, а не из первых двух свечей ряда.
      //
      // Разница принципиальная с тех пор, как появилось расписание торгов:
      // ряд начинается там, где начинается история инструмента, и это часто
      // последний час сессии — расстояние до следующей свечи там не час, а
      // восемнадцать. С таким «шагом» центр свечи (t + шаг/2) уезжал на
      // шесть баров вперёд, и все свечи сессии рисовались одна на другой.
      const stepMs = TF_MS[tf] ?? 60_000;
      stepRef.current = stepMs;

      const view = viewRef.current ?? followView(allCandles);
      // Всё по горизонтали считается в номерах свечей: перерыв в торгах —
      // это отсутствующие бары, а не пустое место на оси.
      const xspan = view.i1 - view.i0 || 1;
      const sxSlot = (slot: number) => layout.plotX + ((slot - view.i0) / xspan) * layout.plotW;
      const sx = (ms: number) => sxSlot(slotOf(allCandles, stepMs, ms));
      const barW = layout.plotW / xspan;
      const yMin = view.y0;
      const yMax = view.y1;
      const yspan = yMax - yMin || 1;
      const sy = (p: number) => layout.plotH - ((p - yMin) / yspan) * layout.plotH;
      const invX = (x: number) =>
        timeOfSlot(allCandles, stepMs, view.i0 + ((x - layout.plotX) / layout.plotW) * xspan);
      const invY = (y: number) => yMin + (1 - y / layout.plotH) * yspan;

      drawPriceGrid(ctx, layout, yMin, yMax, sy);

      // Вертикальная сетка: ось X — игровое время симуляции.
      ctx.strokeStyle = CHART_COLORS.gridWeak;
      ctx.fillStyle = CHART_COLORS.axisTextWeak;
      ctx.font = "10px ui-sans-serif, system-ui";
      ctx.textAlign = "center";
      // Подписи стали длиннее (день недели + дата + время), поэтому и места
      // под каждую нужно больше — иначе соседние наезжают друг на друга.
      const ticks = Math.max(3, Math.min(8, Math.floor(layout.plotW / 165)));
      for (let i = 0; i <= ticks; i++) {
        const slot = view.i0 + (xspan * i) / ticks;
        const ms = timeOfSlot(allCandles, stepMs, slot);
        const x = sxSlot(slot);
        if (x < layout.plotX - 1 || x > layout.plotX + layout.plotW + 1) continue;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, layout.plotH);
        ctx.stroke();
        ctx.fillText(fmtChartTime(ms, stepMs), x, layout.plotH + 16);
      }
      ctx.textAlign = "left";

      ctx.save();
      ctx.beginPath();
      ctx.rect(layout.plotX, 0, layout.plotW, layout.plotH);
      ctx.clip();

      // Объём — под свечами, полупрозрачной гистограммой в нижней части поля.
      if (optionsRef.current.showVolume) {
        const visible = allCandles.slice(Math.max(0, Math.floor(view.i0)), Math.ceil(view.i1) + 1);
        const maxVolume = visible.reduce((max, k) => Math.max(max, k.v), 0);
        if (maxVolume > 0) {
          const zone = layout.plotH * VOLUME_SHARE;
          const width = Math.max(1, barW * BODY_RATIO);
          for (const k of visible) {
            const height = (k.v / maxVolume) * zone;
            const up = k.c >= k.o;
            ctx.fillStyle = up ? (colorsRef.current?.up ?? CHART_COLORS.up) : (colorsRef.current?.down ?? CHART_COLORS.down);
            ctx.globalAlpha = 0.25;
            ctx.fillRect(sx(k.t + stepMs / 2) - width / 2, layout.plotH - height, width, height);
          }
          ctx.globalAlpha = 1;
        }
      }

      drawCandlesticks(ctx, allCandles, sx, sy, layout.plotX, layout.plotW, xspan, {
        bodyRatio: BODY_RATIO,
        // Ширина задаётся явно: вывести её из stepMs/xspan нельзя — ось
        // идёт по номерам свечей, а не по миллисекундам.
        bodyWidth: barW * BODY_RATIO,
        // И шаг тоже: внутри рисовальщика он иначе выводится из первых двух
        // свечей и наступает на те же грабли.
        stepMs,
        up: colorsRef.current?.up,
        down: colorsRef.current?.down,
      });

      // Скользящие средние поверх свечей.
      if (optionsRef.current.showMa) {
        const lines: [ReturnType<typeof sma>, string][] = [
          [sma(allCandles, 20), "#38bdf8"],
          [ema(allCandles, 50), "#f59e0b"],
        ];
        for (const [points, color] of lines) {
          if (points.length < 2) continue;
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          points.forEach((point, i) => {
            const x = sx(point.t + stepMs / 2);
            const y = sy(point.value);
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          });
          ctx.stroke();
        }
        ctx.lineWidth = 1;
      }

      // Разметка игрока + черновик под курсором.
      const items = [...drawingsRef.current];
      if (draftRef.current) items.push(draftRef.current);
      for (const item of items) {
        ctx.strokeStyle = CHART_COLORS.drawing;
        ctx.lineWidth = 1.5;
        if (item.kind === "level" && item.points[0]) {
          const y = sy(item.points[0].price);
          ctx.beginPath();
          ctx.moveTo(layout.plotX, y);
          ctx.lineTo(layout.plotX + layout.plotW, y);
          ctx.stroke();
        } else if (item.kind === "ray" && item.points[0]) {
          // Луч: от точки вправо до края — уровень, который начал
          // действовать с определённого момента, а не «всегда был».
          const y = sy(item.points[0].price);
          ctx.beginPath();
          ctx.moveTo(sx(item.points[0].t), y);
          ctx.lineTo(layout.plotX + layout.plotW, y);
          ctx.stroke();
        } else if (item.kind === "vline" && item.points[0]) {
          const x = sx(item.points[0].t);
          ctx.beginPath();
          ctx.moveTo(x, 0);
          ctx.lineTo(x, layout.plotH);
          ctx.stroke();
        } else if (item.kind === "trend" && item.points.length === 2) {
          ctx.beginPath();
          ctx.moveTo(sx(item.points[0].t), sy(item.points[0].price));
          ctx.lineTo(sx(item.points[1].t), sy(item.points[1].price));
          ctx.stroke();
        } else if (item.kind === "rect" && item.points.length === 2) {
          const x0 = sx(item.points[0].t);
          const x1 = sx(item.points[1].t);
          const y0 = sy(item.points[0].price);
          const y1 = sy(item.points[1].price);
          ctx.fillStyle = "rgba(56,189,248,0.10)";
          ctx.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
          ctx.strokeRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
        }
      }

      // Открытая позиция: точка входа — всегда, стоп-лосс/тейк-профит — тоже
      // всегда, и их можно потянуть мышью (см. onDown/onMove/onUp ниже).
      // Раньше эти уровни были видны только числом в тикете позиций — на
      // графике непонятно было, далеко ли цена от стопа.
      const pos = positionRef.current;
      const slPrice = slDraftRef.current ?? pos?.stopLoss;
      const tpPrice = tpDraftRef.current ?? pos?.takeProfit;
      if (pos) {
        const yEntry = sy(pos.entryPrice);
        ctx.strokeStyle = CHART_COLORS.axisTextStrong;
        ctx.setLineDash([2, 3]);
        ctx.beginPath();
        ctx.moveTo(layout.plotX, yEntry);
        ctx.lineTo(layout.plotX + layout.plotW, yEntry);
        ctx.stroke();
        ctx.setLineDash([]);

        // Сама точка входа — не только уровень цены (он тянется через весь
        // график и не говорит, КОГДА был вход), а стрелка ровно там, где
        // сделка была открыта: по времени и по цене. Вверх для long, вниз
        // для short — так же читается, как вход на настоящих терминалах.
        const xEntry = sx(pos.openedAt);
        if (xEntry >= layout.plotX - 10 && xEntry <= layout.plotX + layout.plotW + 10) {
          const long = pos.side === "long";
          // Кружок со стрелкой внутри — как маркер входа в MT5/большинстве
          // терминалов: чтобы был виден издалека на любом фоне свечи, а не
          // сливался с ней, как голая стрелка.
          //
          // Раньше маркер рисовался с отступом в 14px ОТ ЛИНИИ входа — при
          // сильном приближении/отдалении графика та же дистанция в пикселях
          // соответствует то крошечной, то огромной разнице в цене, и кружок
          // выглядел так, будто вход был совсем на другом уровне. Маркер
          // должен сидеть точно НА линии входа при любом масштабе.
          drawTradeMarker(ctx, xEntry, yEntry, long, CHART_COLORS.accent);
        }
      }
      // Подпись СЛЕВА прямо на линии («SL»/«TP») — как в MT5: бирка справа
      // на шкале говорит цену, а эта — что вообще за уровень, не отрывая
      // взгляд от графика.
      const drawLineLabel = (y: number, color: string, text: string) => {
        ctx.font = "600 10px ui-sans-serif, system-ui";
        ctx.fillStyle = color;
        ctx.fillText(text, layout.plotX + 4, y - 4);
      };
      if (slPrice != null) {
        const y = sy(slPrice);
        ctx.strokeStyle = CHART_COLORS.down;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(layout.plotX, y);
        ctx.lineTo(layout.plotX + layout.plotW, y);
        ctx.stroke();
        ctx.setLineDash([]);
        drawLineLabel(y, CHART_COLORS.down, tRef.current("game.chart.slShort"));
      }
      if (tpPrice != null) {
        const y = sy(tpPrice);
        ctx.strokeStyle = CHART_COLORS.up;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(layout.plotX, y);
        ctx.lineTo(layout.plotX + layout.plotW, y);
        ctx.stroke();
        ctx.setLineDash([]);
        drawLineLabel(y, CHART_COLORS.up, tRef.current("game.chart.tpShort"));
      }
      ctx.lineWidth = 1;
      ctx.restore();

      // Бирки на правой шкале — тот же приём, что и drawLastPriceTag, но со
      // своим цветом на каждый уровень и подписью суммы, которая на кону.
      const drawLevelTag = (levelPrice: number, bg: string, tag: string, amount: number | null, sign: "-" | "+") => {
        const y = sy(levelPrice);
        if (y < -8 || y > layout.plotH + 8) return;
        const amountText = amount != null ? ` ${sign}${fmtUsd(amount)}` : "";
        ctx.font = "600 11px ui-sans-serif, system-ui";
        const label = `${tag} ${fmtPriceLabel(levelPrice)}${amountText}`;
        const w = Math.ceil(ctx.measureText(label).width) + 10;
        ctx.fillStyle = bg;
        ctx.fillRect(layout.plotX + layout.plotW, Math.max(0, Math.min(layout.plotH - 14, y - 7)), Math.max(PADR, w), 14);
        ctx.fillStyle = "#08080d";
        ctx.fillText(label, layout.plotX + layout.plotW + 5, Math.max(10, Math.min(layout.plotH - 4, y + 3)));
      };
      if (pos) drawLevelTag(pos.entryPrice, "rgba(230,233,240,0.85)", tRef.current("game.positions.entry"), null, "+");
      if (slPrice != null && pos) {
        drawLevelTag(slPrice, CHART_COLORS.down, tRef.current("game.order.stopLoss"), levelAmount(pos.entryPrice, slPrice, pos.size, pos.leverage), "-");
      }
      if (tpPrice != null && pos) {
        drawLevelTag(tpPrice, CHART_COLORS.up, tRef.current("game.order.takeProfit"), levelAmount(pos.entryPrice, tpPrice, pos.size, pos.leverage), "+");
      }

      const price = priceRef.current;
      if (price != null) drawLastPriceTag(ctx, price, sy(price), layout);

      // OHLCV — строкой у тикера сверху, как на настоящих платформах
      // (TradingView и т.п.), а не всплывающей подсказкой под курсором:
      // подсказка перекрывала свечи и пропадала, стоило убрать мышь с
      // графика — а именно эти цифры чаще всего смотрят не отрываясь.
      // Под курсором — свеча под курсором, иначе — последняя (текущая).
      const hoverNow = hoverRef.current;
      const hoverInPlot =
        hoverNow != null &&
        hoverNow.mx >= layout.plotX &&
        hoverNow.mx <= layout.plotX + layout.plotW &&
        hoverNow.my >= 0 &&
        hoverNow.my <= layout.plotH;
      const hoverMs = hoverInPlot ? invX(hoverNow.mx) : null;
      const headerCandle = hoverInPlot
        ? (allCandles.find((k) => hoverMs! >= k.t && hoverMs! < k.t + stepMs) ?? allCandles[allCandles.length - 1])
        : allCandles[allCandles.length - 1];

      ctx.font = "600 14px ui-sans-serif, system-ui";
      ctx.fillStyle = CHART_COLORS.axisTextStrong;
      ctx.textAlign = "left";
      ctx.fillText(symbolRef.current, layout.plotX + 10, 20);
      if (headerCandle) {
        const symbolW = ctx.measureText(symbolRef.current).width;
        const up = headerCandle.c >= headerCandle.o;
        ctx.font = "600 11px ui-sans-serif, system-ui";
        ctx.fillStyle = up ? CHART_COLORS.up : CHART_COLORS.down;
        const ohlcv = [
          `O ${fmtPriceLabel(headerCandle.o)}`,
          `H ${fmtPriceLabel(headerCandle.h)}`,
          `L ${fmtPriceLabel(headerCandle.l)}`,
          `C ${fmtPriceLabel(headerCandle.c)}`,
          `V ${Math.round(headerCandle.v).toLocaleString("ru-RU")}`,
        ].join("   ");
        ctx.fillText(ohlcv, layout.plotX + 10 + symbolW + 14, 20);
      }

      // RSI отдельной полосой снизу: накладывать осциллятор на цену нельзя,
      // у него своя шкала 0-100.
      if (optionsRef.current.showRsi) {
        const top = layout.plotH + PAD_BOTTOM;
        const points = rsi(allCandles, 14);
        ctx.strokeStyle = CHART_COLORS.gridWeak;
        ctx.beginPath();
        ctx.moveTo(layout.plotX, top);
        ctx.lineTo(layout.plotX + layout.plotW, top);
        ctx.stroke();
        const ry = (value: number) => top + 8 + (1 - value / 100) * (RSI_HEIGHT - 16);
        for (const level of [30, 70]) {
          ctx.strokeStyle = CHART_COLORS.gridWeak;
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(layout.plotX, ry(level));
          ctx.lineTo(layout.plotX + layout.plotW, ry(level));
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = CHART_COLORS.axisTextWeak;
          ctx.font = "9px ui-sans-serif, system-ui";
          ctx.fillText(String(level), layout.plotX + layout.plotW + 5, ry(level) + 3);
        }
        if (points.length > 1) {
          ctx.strokeStyle = "#a855f7";
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          points.forEach((point, i) => {
            const x = sx(point.t + stepMs / 2);
            const y = ry(point.value);
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          });
          ctx.stroke();
          ctx.lineWidth = 1;
        }
        ctx.fillStyle = CHART_COLORS.axisTextWeak;
        ctx.font = "10px ui-sans-serif, system-ui";
        ctx.fillText("RSI 14", layout.plotX + 6, top + 12);
      }

      // Crosshair. OHLCV уже нарисован строкой у тикера сверху (см. выше) —
      // здесь только линии прицела и всплывающая подсказка для стоп-лосса/
      // тейк-профита (её одной мало на всю ширину графика, ей место у
      // курсора).
      const hov = hoverRef.current;
      if (hoverInPlot && hov) {
        drawCrosshair(ctx, hov.mx, hov.my, layout);
        drawPriceCrosshairTag(ctx, invY(hov.my), hov.my, layout);
        drawTimeCrosshairTag(ctx, fmtChartTime(headerCandle ? headerCandle.t : hoverMs!, stepMs), hov.mx, layout);

        // Курсор у стоп-лосса/тейк-профита открытой позиции — подсказка с
        // тем, что именно на кону: цену уровня и сумму, которая будет
        // потеряна/получена при её достижении.
        const nearSl = pos && slPrice != null && Math.abs(sy(slPrice) - hov.my) <= HIT_TOLERANCE;
        const nearTp = pos && tpPrice != null && Math.abs(sy(tpPrice) - hov.my) <= HIT_TOLERANCE;
        if (pos && (nearSl || nearTp)) {
          const levelPrice = nearSl ? (slPrice as number) : (tpPrice as number);
          const amount = levelAmount(pos.entryPrice, levelPrice, pos.size, pos.leverage);
          drawTooltipBox(
            ctx,
            [
              tRef.current("game.chart.dragHint"),
              `${tRef.current(nearSl ? "game.order.stopLoss" : "game.order.takeProfit")}: ${fmtPriceLabel(levelPrice)}`,
              `${nearSl ? "-" : "+"}${fmtUsd(amount)}`,
            ],
            hov.mx,
            hov.my,
            layout,
          );
        }
      }
    };

    redrawRef.current = draw;
    draw();
  }, [
    liveBars,
    loadError,
    currentPrice,
    symbol,
    t,
    candleColors,
    tf,
    followView,
    drawings,
    tool,
    onAddDrawing,
    onRemoveDrawing,
    showMa,
    showVolume,
    showRsi,
    position,
    onSetStopLoss,
    onSetTakeProfit,
  ]);

  // ── Взаимодействие ──────────────────────────────────────────────────────
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const ro = new ResizeObserver(() => redrawRef.current());
    ro.observe(container);

    /** Где именно нажали: поле, ценовая шкала справа или ось времени снизу. */
    const zoneOf = (mx: number, my: number): DragMode => {
      const lay = layoutRef.current;
      if (!lay) return "pan";
      if (mx > lay.plotX + lay.plotW) return "scaleY";
      if (my > lay.plotH && my <= lay.plotH + PAD_BOTTOM) return "scaleX";
      return "pan";
    };

    /** Курсор рядом со стоп-лоссом/тейк-профитом открытой позиции — потянуть
     *  можно только эти два уровня, точка входа неподвижна. */
    const hitLevel = (mx: number, my: number): "sl" | "tp" | null => {
      const lay = layoutRef.current;
      const view = viewRef.current;
      const pos = positionRef.current;
      if (!lay || !view || !pos) return null;
      if (mx < lay.plotX || mx > lay.plotX + lay.plotW) return null;
      const yspan = view.y1 - view.y0 || 1;
      const sy = (p: number) => lay.plotH - ((p - view.y0) / yspan) * lay.plotH;
      const slPrice = slDraftRef.current ?? pos.stopLoss;
      const tpPrice = tpDraftRef.current ?? pos.takeProfit;
      if (slPrice != null && Math.abs(sy(slPrice) - my) <= HIT_TOLERANCE) return "sl";
      if (tpPrice != null && Math.abs(sy(tpPrice) - my) <= HIT_TOLERANCE) return "tp";
      return null;
    };

    /**
     * Точка данных под курсором. `snap` — притягивать ли её к краям свечи:
     * разметку притягиваем, а крестик и подпись цены нет, иначе значение под
     * курсором перестало бы соответствовать тому, где курсор.
     */
    const dataAt = (mx: number, my: number, snap = false) => {
      const lay = layoutRef.current;
      const view = viewRef.current;
      if (!lay || !view) return null;
      const xspan = view.i1 - view.i0 || 1;
      const yspan = view.y1 - view.y0 || 1;
      const bars = candlesRef.current;
      const stepMs = stepRef.current || 60_000;
      const rawSlot = view.i0 + ((mx - lay.plotX) / lay.plotW) * xspan;
      const rawPrice = view.y0 + (1 - my / lay.plotH) * yspan;
      const point = snap ? snapToBar(bars, rawSlot, rawPrice, magnetRef.current) : { slot: rawSlot, price: rawPrice };
      return { t: timeOfSlot(bars, stepMs, point.slot), price: point.price };
    };

    /** Ближайшая разметка к точке — для ластика. */
    const hitDrawing = (mx: number, my: number): GameDrawing | null => {
      const lay = layoutRef.current;
      const view = viewRef.current;
      if (!lay || !view) return null;
      const xspan = view.i1 - view.i0 || 1;
      const yspan = view.y1 - view.y0 || 1;
      const bars = candlesRef.current;
      const stepMs = stepRef.current || 60_000;
      const sx = (ms: number) => lay.plotX + ((slotOf(bars, stepMs, ms) - view.i0) / xspan) * lay.plotW;
      const sy = (p: number) => lay.plotH - ((p - view.y0) / yspan) * lay.plotH;
      for (const item of [...drawingsRef.current].reverse()) {
        if (item.kind === "level" && item.points[0]) {
          if (Math.abs(sy(item.points[0].price) - my) <= HIT_TOLERANCE) return item;
        } else if (item.kind === "ray" && item.points[0]) {
          // Луч тянется от своей точки вправо: попадание считаем только
          // правее начала.
          if (Math.abs(sy(item.points[0].price) - my) <= HIT_TOLERANCE && mx >= sx(item.points[0].t) - HIT_TOLERANCE) return item;
        } else if (item.kind === "vline" && item.points[0]) {
          if (Math.abs(sx(item.points[0].t) - mx) <= HIT_TOLERANCE) return item;
        } else if (item.kind === "trend" && item.points.length === 2) {
          const x1 = sx(item.points[0].t);
          const y1 = sy(item.points[0].price);
          const x2 = sx(item.points[1].t);
          const y2 = sy(item.points[1].price);
          const dx = x2 - x1;
          const dy = y2 - y1;
          const lengthSq = dx * dx + dy * dy || 1;
          const u = Math.max(0, Math.min(1, ((mx - x1) * dx + (my - y1) * dy) / lengthSq));
          const dist = Math.hypot(mx - (x1 + u * dx), my - (y1 + u * dy));
          if (dist <= HIT_TOLERANCE) return item;
        } else if (item.kind === "rect" && item.points.length === 2) {
          const xs = [sx(item.points[0].t), sx(item.points[1].t)].sort((a, b) => a - b);
          const ys = [sy(item.points[0].price), sy(item.points[1].price)].sort((a, b) => a - b);
          if (mx >= xs[0] - HIT_TOLERANCE && mx <= xs[1] + HIT_TOLERANCE && my >= ys[0] - HIT_TOLERANCE && my <= ys[1] + HIT_TOLERANCE) {
            return item;
          }
        }
      }
      return null;
    };

    const onMove = (e: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      hoverRef.current = { mx, my };
      const drag = dragRef.current;
      const lay = layoutRef.current;

      if (!drag && lay) {
        // Курсор подсказывает, что произойдёт при нажатии.
        const zone = zoneOf(mx, my);
        const level = toolRef.current === "cursor" ? hitLevel(mx, my) : null;
        canvas.style.cursor =
          toolRef.current !== "cursor"
            ? "crosshair"
            : level
              ? "ns-resize"
              : zone === "scaleY"
                ? "ns-resize"
                : zone === "scaleX"
                  ? "ew-resize"
                  : "crosshair";
      }

      if (drag && lay) {
        if (drag.mode === "pan") {
          const span = drag.startView.i1 - drag.startView.i0;
          const di = ((mx - drag.mx) / lay.plotW) * span;
          const pspan = drag.startView.y1 - drag.startView.y0;
          const dp = ((my - drag.my) / lay.plotH) * pspan;
          viewRef.current = clampView({
            i0: drag.startView.i0 - di,
            i1: drag.startView.i1 - di,
            y0: drag.startView.y0 + dp,
            y1: drag.startView.y1 + dp,
          });
        } else if (drag.mode === "scaleY") {
          // Тянем вверх по ценовой шкале — окно цен сужается, свечи
          // растягиваются по вертикали. Экспонента, чтобы движение
          // ощущалось одинаково в любом масштабе.
          const factor = Math.exp((my - drag.my) / 220);
          const span = (drag.startView.y1 - drag.startView.y0) * factor;
          const center = (drag.startView.y0 + drag.startView.y1) / 2;
          viewRef.current = clampView({ ...drag.startView, y0: center - span / 2, y1: center + span / 2 });
        } else if (drag.mode === "scaleX") {
          // По оси времени: вправо — растягиваем (свечей меньше, они шире),
          // влево — сжимаем и видим больше истории.
          const factor = Math.exp((drag.mx - mx) / 220);
          const span = (drag.startView.i1 - drag.startView.i0) * factor;
          // Правый край (текущая цена) остаётся на месте — так ведут себя
          // биржевые терминалы.
          viewRef.current = clampView({ ...drag.startView, i0: drag.startView.i1 - span });
        } else if (drag.mode === "draw" && draftRef.current) {
          const point = dataAt(mx, my, true);
          if (point) {
            const draft = draftRef.current;
            draft.points =
              draft.kind === "level" || draft.kind === "ray" || draft.kind === "vline"
                ? [point]
                : [draft.points[0], point];
          }
        } else if (drag.mode === "sl" || drag.mode === "tp") {
          // Без магнита к барам: стоп и тейк ставят по своей логике, а не по
          // хаям/лоям свечей, как разметку.
          const point = dataAt(mx, my, false);
          if (point) {
            if (drag.mode === "sl") slDraftRef.current = point.price;
            else tpDraftRef.current = point.price;
          }
        }
      }
      redrawRef.current();
    };

    const onDown = (e: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const view = materializeView();
      const active = toolRef.current;

      if (active === "erase") {
        const hit = hitDrawing(mx, my);
        if (hit) removeRef.current(hit.id);
        redrawRef.current();
        return;
      }

      if (active !== "cursor") {
        const point = dataAt(mx, my, true);
        if (point) {
          const singlePoint = active === "level" || active === "ray" || active === "vline";
          draftRef.current = {
            id: crypto.randomUUID(),
            kind: active as GameDrawingKind,
            points: singlePoint ? [point] : [point, point],
          };
          dragRef.current = { mode: "draw", mx, my, startView: { ...view } };
        }
        return;
      }

      const level = hitLevel(mx, my);
      if (level) {
        dragRef.current = { mode: level, mx, my, startView: { ...view } };
        return;
      }

      dragRef.current = { mode: zoneOf(mx, my), mx, my, startView: { ...view } };
      if (dragRef.current.mode === "pan") canvas.style.cursor = "grabbing";
    };

    const onUp = () => {
      const dragMode = dragRef.current?.mode;
      const pos = positionRef.current;
      if (pos && (dragMode === "sl" || dragMode === "tp")) {
        const finalPrice = dragMode === "sl" ? slDraftRef.current : tpDraftRef.current;
        if (finalPrice != null) {
          if (dragMode === "sl") setSlRef.current?.(pos.id, finalPrice);
          else setTpRef.current?.(pos.id, finalPrice);
        }
        dragRef.current = null;
        canvas.style.cursor = "crosshair";
        redrawRef.current();
        return;
      }
      const draft = draftRef.current;
      if (draft) {
        // Случайный клик тем же инструментом не должен оставлять точку
        // нулевой длины: у линии и прямоугольника концы обязаны различаться.
        const singlePoint = draft.kind === "level" || draft.kind === "ray" || draft.kind === "vline";
        const meaningful =
          singlePoint ||
          (draft.points.length === 2 && (draft.points[0].t !== draft.points[1].t || draft.points[0].price !== draft.points[1].price));
        if (meaningful) addRef.current(draft);
        draftRef.current = null;
        // Инструмент отжимается сам: нарисовал уровень — вернулся курсор.
        // Иначе следующий клик по графику ставит ещё одну линию, хотя
        // человек просто хотел посмотреть цену под курсором.
        setTool("cursor");
      }
      dragRef.current = null;
      canvas.style.cursor = "crosshair";
      // Жест закончился — запоминаем масштаб.
      persistViewRef.current();
      redrawRef.current();
    };

    const onLeave = () => {
      hoverRef.current = null;
      redrawRef.current();
    };

    const onDouble = () => {
      viewRef.current = null;
      setFollowing(true);
      persistViewRef.current();
      redrawRef.current();
    };

    const onWheel = (e: WheelEvent) => {
      const lay = layoutRef.current;
      if (!lay) return;
      e.preventDefault();
      const v = materializeView();
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const factor = e.deltaY > 0 ? 1.1 : 0.9;
      const fx = Math.min(1, Math.max(0, (mx - lay.plotX) / lay.plotW));
      const fy = Math.min(1, Math.max(0, my / lay.plotH));
      const iCursor = v.i0 + fx * (v.i1 - v.i0);
      // Колесо над графиком — только время, над шкалой цены — только цена
      // (как на форексе и карте ордеров, см. lib/useChartInteractions.ts).
      let next: View = { ...v };
      if (mx >= lay.plotX + lay.plotW) {
        const pCursor = v.y1 - fy * (v.y1 - v.y0);
        const pSpan = (v.y1 - v.y0) * factor;
        next = { ...next, y1: pCursor + fy * pSpan, y0: pCursor - (1 - fy) * pSpan };
      } else {
        const iSpan = (v.i1 - v.i0) * factor;
        next = { ...next, i0: iCursor - fx * iSpan, i1: iCursor + (1 - fx) * iSpan };
      }
      next = clampView(next);
      if (mx < lay.plotX + lay.plotW) {
        // Шкала цены раздвигается под свечи, попавшие в новое окно, — иначе
        // при отдалении они уходили за верх и низ. Только раздвигается.
        const natural = priceRange(visibleCandles(), next.i0, next.i1);
        if (natural.y0 < next.y0 || natural.y1 > next.y1) {
          next = { ...next, y0: Math.min(next.y0, natural.y0), y1: Math.max(next.y1, natural.y1) };
        }
      }
      viewRef.current = next;
      persistViewRef.current();
      redrawRef.current();
    };

    canvas.addEventListener("mousemove", onMove);
    canvas.addEventListener("mousedown", onDown);
    window.addEventListener("mouseup", onUp);
    canvas.addEventListener("mouseleave", onLeave);
    canvas.addEventListener("dblclick", onDouble);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    canvas.style.cursor = "crosshair";

    return () => {
      ro.disconnect();
      canvas.removeEventListener("mousemove", onMove);
      canvas.removeEventListener("mousedown", onDown);
      window.removeEventListener("mouseup", onUp);
      canvas.removeEventListener("mouseleave", onLeave);
      canvas.removeEventListener("dblclick", onDouble);
      canvas.removeEventListener("wheel", onWheel);
    };
  }, [clampView, materializeView, priceRange, visibleCandles]);

  const toolButton = "px-2 py-1 rounded-md text-xs font-medium transition";

  return (
    <div className="flex h-full w-full flex-col">
      <div className="flex flex-wrap items-center gap-2 px-1 pb-2">
        {opensAt != null && (
          <span
            className="rounded-md bg-surface-2 px-2 py-1 text-[11px] font-medium text-muted"
            title={t("game.chart.marketClosedHint")}
          >
            {t("game.chart.marketClosed", {
              when: new Date(opensAt).toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" }),
            })}
          </span>
        )}
        <div className="flex items-center gap-0.5 rounded-lg bg-surface-2 p-0.5">
          {timeframes.map((code) => (
            <Hint key={code} text={t(`game.chart.tf.${code}.hint`)}>
              <button
                type="button"
                onClick={() => setTf(code)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition ${
                  tf === code ? "bg-accent text-white" : "text-muted hover:text-fg"
                }`}
              >
                {TF_LABEL[code] ?? code}
              </button>
            </Hint>
          ))}
        </div>

        {/* Инструменты разметки — те же, что на форексе и карте ордеров. */}
        <div className="flex items-center gap-0.5 rounded-lg bg-surface-2 p-0.5">
          {/* Магнит стоит рядом с инструментами, а не среди индикаторов: он
              меняет поведение рисования, а не то, что видно на графике. */}
          <Hint text={t(magnet ? "game.chart.magnet.on" : "game.chart.magnet.off")}>
            <button
              type="button"
              onClick={() => setMagnet((v) => !v)}
              aria-label={t("game.chart.magnet")}
              aria-pressed={magnet}
              className={`${toolButton} ${magnet ? "bg-accent/20 text-accent" : "text-muted hover:text-fg"}`}
            >
              <Magnet size={13} />
            </button>
          </Hint>
          {TOOLS.map(({ id, Icon }) => (
            <Hint key={id} text={t(`game.chart.tool.${id}.hint`)}>
              <button
                type="button"
                onClick={() => setTool(id)}
                aria-label={t(`game.chart.tool.${id}`)}
                className={`${toolButton} ${tool === id ? "bg-accent text-white" : "text-muted hover:text-fg"}`}
              >
                <Icon size={13} />
              </button>
            </Hint>
          ))}
        </div>

        <div className="flex items-center gap-0.5 rounded-lg bg-surface-2 p-0.5">
          {(
            [
              ["ma", showMa, setShowMa],
              ["volume", showVolume, setShowVolume],
              ["rsi", showRsi, setShowRsi],
            ] as const
          ).map(([key, value, set]) => (
            <Hint key={key} text={t(`game.chart.indicator.${key}.hint`)}>
              <button
                type="button"
                onClick={() => set(!value)}
                className={`${toolButton} ${value ? "bg-accent/20 text-accent" : "text-muted hover:text-fg"}`}
              >
                {t(`game.chart.indicator.${key}`)}
              </button>
            </Hint>
          ))}
        </div>

        <div className="ml-auto flex items-center gap-1">
          <button type="button" className={`${toolButton} text-muted hover:text-fg`} onClick={() => zoomBy(1.4)} title={t("game.chart.zoomOut")}>
            <Minus size={14} />
          </button>
          <button type="button" className={`${toolButton} text-muted hover:text-fg`} onClick={() => zoomBy(0.7)} title={t("game.chart.zoomIn")}>
            <Plus size={14} />
          </button>
          <button
            type="button"
            className={`${toolButton} inline-flex items-center gap-1 ${following ? "text-accent" : "text-muted hover:text-fg"}`}
            onClick={resetView}
            title={t("game.chart.resetHint")}
          >
            {following ? <Radio size={14} /> : <Maximize2 size={14} />}
            {following ? t("game.chart.live") : t("game.chart.backToPrice")}
          </button>
        </div>
      </div>

      {/* «Копим данные…» рисует сам канвас (см. draw(), ветка allCandles.length
          < 2) — своим шрифтом и в теме графика. Раньше та же надпись ЕЩЁ РАЗ
          рисовалась поверх HTML-оверлеем по состоянию loading, и оба условия
          пересекались (loading уже false, а свечей всё ещё меньше двух) —
          два одинаковых текста наезжали друг на друга. */}
      <div ref={containerRef} className="relative min-h-[240px] flex-1">
        <canvas ref={canvasRef} className="absolute inset-0" />
      </div>

      <div className="px-1 pt-1 text-[11px] text-faint">{t("game.chart.hint")}</div>
    </div>
  );
}
