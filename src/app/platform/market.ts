import { kinds, cursors, legacyDefaultPins } from "./drawingTools";
import type { UTCTimestamp } from "lightweight-charts";
import { z } from "zod";

export const frames = [
  "1m",
  "3m",
  "5m",
  "15m",
  "30m",
  "1h",
  "2h",
  "4h",
  "6h",
  "12h",
  "1d",
  "1w",
  "1M",
] as const;
export type Frame = (typeof frames)[number];
const bybitInterval = [
  "1",
  "3",
  "5",
  "15",
  "30",
  "60",
  "120",
  "240",
  "360",
  "720",
  "D",
  "W",
  "M",
];
export const venues = [
  "Binance Spot",
  "Binance Futures",
  "Bybit Spot",
  "Bybit Futures",
] as const;
export type Venue = (typeof venues)[number];
export const studies = [
  "Объём",
  "EMA 20",
  "SMA 50",
  "WMA 20",
  "VWAP",
  "Bollinger",
  "RSI 14",
  "MACD",
  "ATR 14",
  "Stoch",
] as const;
export type Study = (typeof studies)[number];
export const symbolPattern = /^[A-Z0-9]{1,24}USDT$/;
const ticker = z.string().regex(symbolPattern);
const point = z.object({
  time: z.number().positive(),
  price: z.number().positive(),
});
const color = z.string().regex(/^#[0-9a-f]{6}$/i);
const percent = z.number().int().min(0).max(100);
export const drawingStyle = z.object({
  color: color.optional(),
  opacity: percent.optional(),
  width: z.number().int().min(1).max(20).optional(),
  dash: z.enum(["solid", "dashed", "dotted"]).optional(),
  priceLabel: z.boolean().optional(),
  fillColor: color.optional(),
  fillOpacity: percent.optional(),
  textColor: color.optional(),
  textOpacity: percent.optional(),
  fontSize: z.number().int().min(8).max(48).optional(),
  bold: z.boolean().optional(),
  italic: z.boolean().optional(),
  align: z.enum(["left", "center", "right"]).optional(),
  valign: z.enum(["top", "middle", "bottom"]).optional(),
});
export type DrawingStyle = z.infer<typeof drawingStyle>;
export const drawing = drawingStyle.extend({
  kind: z.enum(kinds),
  extra: z.array(point).max(2048).optional(),
  image: z
    .string()
    .max(400000)
    .regex(/^data:image\/png;base64,[a-zA-Z0-9+/=]+$/)
    .optional(),
  fixed: z.object({ x: z.number(), y: z.number() }).optional(),
  pane: z.number().int().min(0).max(15).optional(),
  hidden: z.boolean().optional(),
  layoutName: z.string().max(32).optional(),
  visibleFrames: z.array(z.enum(frames)).max(frames.length).optional(),
  locked: z.boolean().optional(),
  text: z.string().max(1024).optional(),
  a: point,
  b: point.optional(),
  rr: z.number().positive().optional(),
});
export type Drawing = z.infer<typeof drawing>;
export const styles = [
  "Бары",
  "Свечи",
  "Полые свечи",
  "Свечи объёма",
  "Линия",
  "Линия с точками",
  "Ступенчатая линия",
  "Область",
  "Область HLC",
  "Базовая линия",
  "Столбцы",
  "Мин-Макс",
  "Хейкен Аши",
] as const;
export type ChartStyle = (typeof styles)[number];
export const scales = ["Обычная", "Логарифм", "Проценты"] as const;
export type Scale = (typeof scales)[number];
export const syncDefaults = {
  instrument: true,
  interval: false,
  crosshair: false,
  time: false,
  range: false,
};
export type SyncSettings = typeof syncDefaults;
const syncSchema = z.object({
  instrument: z.boolean(),
  interval: z.boolean(),
  crosshair: z.boolean(),
  time: z.boolean(),
  range: z.boolean(),
});
const defaultFrames: Frame[] = [
  "1h",
  "15m",
  "4h",
  "1d",
  "5m",
  "1m",
  "12h",
  "1w",
  "30m",
  "2h",
  "3m",
  "6h",
  "1M",
  "1h",
  "15m",
  "4h",
];

const appearanceSchema = z.object({
  up: color.default("#13b398"),
  down: color.default("#f25870"),
  line: color.default("#4c92ff"),
  previousClose: z.boolean().default(false),
  hideOpen: z.boolean().default(false),
  thin: z.boolean().default(true),
  wicks: z.boolean().default(true),
  borders: z.boolean().default(false),
  precision: z.number().int().min(-1).max(10).default(-1),
  offset: z.number().int().min(-12).max(14).default(0),
  venue: z.boolean().default(true),
  ohlc: z.boolean().default(true),
  volume: z.boolean().default(true),
  lastPrice: z.boolean().default(true),
  priceLine: z.boolean().default(true),
  horizontal: z.boolean().default(true),
  vertical: z.boolean().default(true),
});
export const defaultAppearance = appearanceSchema.parse({});
export type Appearance = z.infer<typeof appearanceSchema>;
const viewSchema = z.object({
  style: z.enum(styles).default("Свечи"),
  scale: z.enum(scales).default("Обычная"),
  inverted: z.boolean().default(false),
  appearance: appearanceSchema.default(defaultAppearance),
});
export type ChartView = z.infer<typeof viewSchema>;
export const defaultView = viewSchema.parse({});
const weights = z.array(z.number().positive().max(10)).max(10);
const layout = viewSchema.extend({
  splits: z
    .record(
      z.string(),
      z.object({ rows: weights.optional(), columns: weights.optional() }),
    )
    .default({}),
  views: z.array(viewSchema.nullable()).max(16).default([]),
  sync: syncSchema.default(syncDefaults),
  arrangement: z.string().default(""),
  count: z
    .number()
    .int()
    .refine((n) => [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 14, 16].includes(n)),
  intervals: z
    .array(z.enum(frames))
    .refine((v) => v.length === 8 || v.length === 16)
    .transform((v) => [...v, ...defaultFrames.slice(v.length)]),
  indicators: z.array(z.enum(studies)),
});
export const preferences = layout
  .extend({
    notifications: z.boolean().default(true),
    layouts: z
      .array(layout.extend({ name: z.string().min(1).max(32) }))
      .max(12)
      .default([]),
    venue: z.enum(venues),
    symbol: ticker,
    instruments: z
      .array(z.object({ symbol: ticker, venue: z.enum(venues) }))
      .max(16)
      .default([]),
    favorites: z.array(ticker),
    pins: z.array(z.enum([...cursors, ...kinds, "Увеличение"])).default([]),
    pinsVersion: z.literal(1).optional(),
    palette: z.object({ x: z.number(), y: z.number() }).optional(),
    showPins: z.boolean().default(true),
    repeatTool: z.boolean().default(false),
    linkDrawings: z.boolean().default(true),
    weakMagnet: z.boolean().default(false),
    snapStudies: z.boolean().default(false),
    lockDrawings: z.boolean().default(false),
    magnet: z.boolean().default(false),
    activeLayout: z.string().max(32).optional(),
    editorPosition: z.object({ x: z.number(), y: z.number() }).optional(),
    drawingTemplates: z
      .array(
        z.object({
          name: z.string().min(1).max(40),
          kind: z.enum(kinds),
          style: drawingStyle,
        }),
      )
      .max(100)
      .default([]),
    marks: z.record(z.string(), z.array(drawing)),
    light: z.boolean(),
    risk: z.number().positive(),
    rr: z.number().positive(),
  })
  .transform((settings) => {
    // Only discard the untouched preset from versions that preselected tools.
    const preset =
      !settings.pinsVersion &&
      settings.pins.length === legacyDefaultPins.length &&
      settings.pins.every((tool, index) => tool === legacyDefaultPins[index]);
    return {
      ...settings,
      pins: preset ? [] : settings.pins,
      pinsVersion: 1 as const,
    };
  });
export type Settings = z.infer<typeof preferences>;
export const initial: Settings = {
  venue: "Binance Spot",
  symbol: "BTCUSDT",
  ...defaultView,
  views: [],
  notifications: true,
  layouts: [],
  arrangement: "",
  splits: {},
  count: 1,
  intervals: defaultFrames,
  sync: syncDefaults,
  instruments: [],
  favorites: ["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT"],
  indicators: ["Объём", "EMA 20"],
  pins: [],
  pinsVersion: 1,
  showPins: true,
  repeatTool: false,
  linkDrawings: true,
  weakMagnet: false,
  snapStudies: false,
  lockDrawings: false,
  magnet: false,
  drawingTemplates: [],
  marks: {},
  light: false,
  risk: 100,
  rr: 3,
};
export type Bar = {
  time: UTCTimestamp;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};
export type Quote = {
  symbol: string;
  price: number;
  change: number;
  turnover: number;
};
export function endpoints(venue: Venue, symbol: string) {
  const linear = venue.endsWith("Futures"),
    bybit = venue.startsWith("Bybit");
  const category = linear ? "linear" : "spot";
  const base = linear
    ? "https://fapi.binance.com/fapi/v1"
    : "https://data-api.binance.vision/api/v3";
  const api = "https://api.bybit.com/v5/market";
  return {
    bybit,
    tickers: bybit
      ? api + "/tickers?category=" + category
      : base + "/ticker/24hr" + (linear ? "" : "?type=MINI"),
    history: (frame: Frame, limit = 500, before?: number) =>
      (bybit
        ? `${api}/kline?category=${category}&symbol=${symbol}&interval=${bybitInterval[frames.indexOf(frame)]}&limit=${limit}`
        : `${base}/klines?symbol=${symbol}&interval=${frame}&limit=${limit}`) +
      (before
        ? "&" + (bybit ? "end" : "endTime") + "=" + (before * 1000 - 1)
        : ""),
    socket: bybit
      ? `wss://stream.bybit.com/v5/public/${category}`
      : linear
        ? "wss://fstream.binance.com/market/stream"
        : "wss://data-stream.binance.vision/stream",
    topic: (frame: Frame) =>
      bybit
        ? `kline.${bybitInterval[frames.indexOf(frame)]}.${symbol}`
        : `${symbol.toLowerCase()}@kline_${frame}`,
  };
}
function rows(data: unknown): unknown[] {
  if (Array.isArray(data)) return data;
  const list = (data as { result?: { list?: unknown } })?.result?.list;
  if (!Array.isArray(list)) throw Error("Некорректный ответ биржи");
  return list;
}
export function quotes(data: unknown): Quote[] {
  return rows(data).flatMap((raw) => {
    const r = raw as Record<string, string>;
    if (!r || !symbolPattern.test(r.symbol)) return [];
    const price = Number(r.lastPrice),
      turnover = Number(r.quoteVolume ?? r.turnover24h);
    const change =
      r.price24hPcnt != null
        ? Number(r.price24hPcnt) * 100
        : (price / Number(r.openPrice) - 1) * 100;
    return price > 0 &&
      turnover > 0 &&
      [price, turnover, change].every(Number.isFinite)
      ? [{ symbol: r.symbol, price, turnover, change }]
      : [];
  });
}
export function bar(row: unknown): Bar | null {
  if (!Array.isArray(row) || row.length < 6) return null;
  const [ms, open, high, low, close, volume] = row.slice(0, 6).map(Number);
  if (
    ![ms, open, high, low, close, volume].every(Number.isFinite) ||
    ms <= 0 ||
    low <= 0 ||
    volume < 0 ||
    high < Math.max(open, close) ||
    low > Math.min(open, close)
  )
    return null;
  return {
    time: Math.floor(ms / 1000) as UTCTimestamp,
    open,
    high,
    low,
    close,
    volume,
  };
}
export function history(data: unknown) {
  const out = new Map<number, Bar>();
  for (const row of rows(data)) {
    const b = bar(row);
    if (b) out.set(b.time, b);
  }
  return [...out.values()].sort((a, b) => a.time - b.time);
}
export function live(data: string) {
  const message = JSON.parse(data);
  const k = message?.data?.k ?? message?.data?.[0];
  return {
    topic: message?.stream ?? message?.topic,
    candle: k
      ? bar([
          k.t ?? k.start,
          k.o ?? k.open,
          k.h ?? k.high,
          k.l ?? k.low,
          k.c ?? k.close,
          k.v ?? k.volume,
        ])
      : null,
  };
}
export function merge(bars: Bar[], next: Bar) {
  const last = bars.at(-1);
  if (last && next.time < last.time) return bars;
  return [
    ...(last?.time === next.time ? bars.slice(0, -1) : bars.slice(-4999)),
    next,
  ];
}
export function position(d: Drawing, risk: number) {
  if (!d.b || (d.kind !== "Лонг" && d.kind !== "Шорт")) return null;
  const distance = (d.a.price - d.b.price) * (d.kind === "Лонг" ? 1 : -1);
  const target = d.a.price + (d.a.price - d.b.price) * (d.rr ?? 3);
  return distance > 0 && target > 0 ? { target, size: risk / distance } : null;
}
export function crossed(before: number, now: number, level: number) {
  return (before < level && now >= level) || (before > level && now <= level);
}
const prices = [2, 4, 8].map(
  (maximumFractionDigits) =>
    new Intl.NumberFormat("en-US", { maximumFractionDigits }),
);
export function fmt(x: number) {
  return prices[x < 1 ? 2 : x < 100 ? 1 : 0].format(x);
}

export function retracements(d: Drawing) {
  if (!d.b) return [];
  const end = d.b.price;
  return (
    d.kind === "Фибоначчи" ? [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1] : [0, 1]
  ).map((r) => ({
    value: end + (d.a.price - end) * r,
    title:
      d.kind === "Фибоначчи"
        ? (r * 100).toFixed(1) + "%"
        : r
          ? "Начало"
          : "Конец",
  }));
}

export function heikinAshi(bars: Bar[]): Bar[] {
  let prior: Bar | undefined;
  return bars.map((b) => {
    const close = (b.open + b.high + b.low + b.close) / 4;
    const open = prior
      ? (prior.open + prior.close) / 2
      : (b.open + b.close) / 2;
    prior = {
      ...b,
      open,
      close,
      high: Math.max(b.high, open, close),
      low: Math.min(b.low, open, close),
    };
    return prior;
  });
}

export function chartLink(url: string, s: Settings) {
  const target = new URL(url);
  target.hash = "";
  target.search = new URLSearchParams({
    pair: s.symbol,
    venue: s.venue,
    frame: s.intervals[0],
  }).toString();
  return target.href;
}
export function fromLink(query: string, s: Settings): Settings {
  const params = new URLSearchParams(query);
  const parsed = z
    .object({ symbol: ticker, venue: z.enum(venues), frame: z.enum(frames) })
    .safeParse({
      symbol: params.get("pair"),
      venue: params.get("venue"),
      frame: params.get("frame"),
    });
  if (!parsed.success) return s;
  const { frame, ...selection } = parsed.data;
  return {
    ...s,
    ...selection,
    instruments: s.instruments.map((v, i) => (i === 0 ? selection : v)),
    intervals: s.sync.interval
      ? s.intervals.map(() => frame)
      : [frame, ...s.intervals.slice(1)],
  };
}

export function chartView(s: Settings, i: number): ChartView {
  return (
    s.views[i] ?? {
      style: s.style,
      scale: s.scale,
      inverted: s.inverted,
      appearance: s.appearance,
    }
  );
}
export function updateView(
  s: Settings,
  i: number,
  change: Partial<ChartView>,
  all = false,
): Partial<Settings> {
  const view = { ...chartView(s, i), ...change };
  if (all || (s.count === 1 && !s.views.length)) return { ...view, views: [] };
  const views = s.views.slice();
  while (views.length <= i) views.push(null);
  views[i] = view;
  return { views };
}
export function zoneLabel(offset: number) {
  return offset === 0 ? "UTC" : "UTC" + (offset > 0 ? "+" : "") + offset;
}
const fixedPrices = Array.from(
  { length: 11 },
  (_, digits) =>
    new Intl.NumberFormat("en-US", {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }),
);
export function displayPrice(value: number, precision: number) {
  return fixedPrices[precision]?.format(value) ?? fmt(value);
}
