// Общий для API и страницы контракт. Время — начало закрытой минуты (UTC, мс).
export const MINUTE = 60_000;
export const FLUSH_DELAY = 10_000;
export const HISTORY = 30;
export const MIN_SAMPLES = 24;
export const SYMBOLS = ["BTCUSDT", "ETHUSDT"] as const;
export const EXCHANGES = ["binance-futures", "binance-spot"] as const;

export function closedDepthMinute(now: number) {
  // Коллектор начинает писать предыдущую минуту в :01, ленту и стакан раздельно.
  return Math.floor((now - FLUSH_DELAY) / MINUTE) * MINUTE - MINUTE;
}

export const INTERVALS = ["1m", "5m", "15m", "1h", "4h", "12h", "1d", "1w"] as const;
export type Interval = (typeof INTERVALS)[number];
export type SymbolName = (typeof SYMBOLS)[number];
export type Venue = (typeof EXCHANGES)[number];
export const MINUTES = { "1m": 1, "5m": 5, "15m": 15, "1h": 60, "4h": 240, "12h": 720, "1d": 1440, "1w": 10080 };
export const BANDS = [0.1, 0.25, 0.5, 1, 3, 5, 8] as const;
// Agrees with collector/depth.mjs, in percent.
export const INNER_BANDS = [0.05, 0.17, 0.37, 0.75, 2, 4, 6.5] as const;
export const WINDOW = 120;
export function align(ms: number, step: number) {
  // Binance weeks start on Monday 00:00 UTC. Unix epoch starts on Thursday.
  const origin = step === MINUTES["1w"] * MINUTE ? 4 * 86400000 : 0;
  return Math.floor((ms - origin) / step) * step + origin;
}

export type Reading = {
  exchange: string;
  t: Date;
  o: number | null;
  h: number | null;
  l: number | null;
  c: number | null;
  buy: number | null;
  sell: number | null;
  trades: number | null;
  tradeDelta?: number | null;
  levels: number[] | null;
  innerLevels?: number[];
  /** All minutes had visible orders but none covered even the inner edge. */
  observedMask?: number | null;
  mask: number | null;
  epoch: number | null;
  samples: number | null;
  latest?: Date | null;
  bidDepthBps?: number | null;
  askDepthBps?: number | null;
};
export type DepthBar = {
  t: number;
  price: [number, number, number, number] | null;
  flow: [number, number, number] | null;
  tradeDelta: number | null;
  levels: number[] | null;
  mask: number;
  z: (number | null)[] | null;
  history: number;
  // Only for scored sub-bands. Do not send the 14 baseline values per bar.
  inner?: Record<number, [number, number]>; // [z, volume]
  /** Z of observed orders only. Kept separate from verified depth. */
  observed?: Record<number, number>;
};
export type Panel = {
  exchange: Venue;
  bars: DepthBar[];
  profile?: [number, number][];
  /** Guaranteed bid and ask coverage in basis points for the last closed minute. */
  coverage?: [number, number];
};
export type DepthFrame = {
  tapeEnabled?: boolean;
  imbalanceEnabled?: boolean;
  symbol: SymbolName;
  interval: Interval;
  minute: number;
  profileAt: number;
  refreshedAt?: number;
  panels: Panel[];
};

function reading(row: Reading | undefined, t: number, step: number, minute: number): DepthBar {
  const b: DepthBar = {
    t,
    price: null,
    flow: null,
    tradeDelta: null,
    levels: null,
    mask: 0,
    z: null,
    history: 0,
  };
  if (!row) return b;
  const { o, h, l, c, buy, sell, trades, levels } = row;
  b.tradeDelta = row.tradeDelta ?? null;
  if (o != null && h != null && l != null && c != null && l > 0) b.price = [o, h, l, c];
  if (buy != null && sell != null && trades != null)
    b.flow = [+buy.toPrecision(8), +sell.toPrecision(8), trades];
  const live = t <= minute && t + step > minute;
  const elapsed = Math.min(step, minute + MINUTE - t) / MINUTE;
  const full = (row.samples ?? 0) >= elapsed * 0.8;
  const fresh = !live || !row.latest || +row.latest === minute;
  // Keep the first, incomplete bar visible while collecting. It cannot enter the baseline.
  if (
    levels?.length === 14 &&
    row.epoch != null &&
    fresh &&
    row.samples &&
    (full || (live && elapsed * MINUTE < step))
  ) {
    b.mask = full ? (row.mask ?? 0) : 0;
    b.levels = levels.map((x) => (x < 0 || !Number.isFinite(x) ? -1 : +x.toPrecision(7)));
  }
  return b;
}

// Calendar slots stay in place across gaps. Never pool the three populations.
export function calculatePanel(rows: Reading[], venue: Venue, interval: Interval, minute: number) {
  const step = MINUTES[interval] * MINUTE;
  const end = align(minute, step);
  const byTime = new Map(rows.filter((r) => r.exchange === venue).map((r) => [+r.t, r]));
  const series = Array.from({ length: WINDOW + HISTORY }, (_, i) => {
    const t = end - (WINDOW + HISTORY - 1 - i) * step;
    return reading(byTime.get(t), t, step, minute);
  });
  for (let i = HISTORY; i < series.length; i++) {
    const b = series[i];
    const closed = b.t + step <= minute + MINUTE;
    if (!b.levels) continue;
    const epoch = byTime.get(b.t)?.epoch;
    function score(k: number, source: "full" | "inner" | "observed") {
      function observed(bar: DepthBar) {
        if (!bar.levels) return;
        const bit = 1 << k;
        if (source === "full") return bar.mask & bit ? bar.levels[k] : undefined;
        const row = byTime.get(bar.t);
        if (source === "inner") return row?.innerLevels?.[k];
        // A resync discards previously seen far orders. Mixing old and new
        // books would make the reset itself look like a liquidity change.
        if (row?.epoch === epoch && row?.observedMask && (row.observedMask & bit) &&
            !(bar.mask & bit) && bar.levels[k] > 0) return bar.levels[k];
      }
      const value = observed(b);
      if (value == null || value < 0 || !Number.isFinite(value)) return null;
      let n = 0, mean = 0, sum = 0;
      for (let j = i - HISTORY; j < i; j++) {
        const x = observed(series[j]);
        if (x == null || x < 0 || !Number.isFinite(x)) continue;
        n++;
        const d = x - mean;
        mean += d / n;
        sum += d * (x - mean);
      }
      if (source !== "observed") b.history = Math.max(b.history, n);
      if (!closed || n < MIN_SAMPLES || !(sum > 0)) return null;
      return +((value - mean) / Math.sqrt(sum / n)).toFixed(4);
    }
    const scores = b.levels.map((_, k) => {
      const z = score(k, "full");
      if (z === null) {
        const narrow = score(k, "inner");
        if (narrow !== null) {
          const value = byTime.get(b.t)!.innerLevels![k];
          (b.inner ??= {})[k] = [narrow, +value.toPrecision(7)];
        } else if (closed) {
          const visible = score(k, "observed");
          if (visible !== null) (b.observed ??= {})[k] = visible;
        }
      }
      return z;
    });
    if (closed) b.z = scores;
  }
  return series.slice(HISTORY);
}

export function notional(bar: DepthBar, side: 0 | 1, last: 3 | 6) {
  let total = 0,
    count = 0,
    partial = false;
  for (let i = side * 7; i <= side * 7 + last; i++) {
    const x = bar.levels?.[i];
    if (x != null && x >= 0) {
      total += x;
      count++;
    }
    if (!(bar.mask & (1 << i))) partial = true;
  }
  return { value: count ? total : null, partial: partial || count < last + 1 };
}
export function imbalance(bar: DepthBar, band: number) {
  const bid = bar.levels?.[band],
    ask = bar.levels?.[7 + band];
  if (bid == null || ask == null || bid < 0 || ask < 0 || bid + ask === 0) return null;
  return (100 * (bid - ask)) / (bid + ask);
}

// Return overlapping bars on retries. Never use client timestamps as SQL bounds.
export function compactUpdate(frame: DepthFrame, since: number): DepthFrame {
  const delta = frame.minute - since;
  if (delta < 0 || delta > MINUTE * 3 || delta % MINUTE !== 0 || since < (frame.refreshedAt ?? 0))
    return frame;
  const step = MINUTES[frame.interval] * MINUTE;
  const start = align(since - 3 * MINUTE, step);
  return {
    ...frame,
    panels: frame.panels.map((p) => ({
      exchange: p.exchange,
      coverage: p.coverage,
      bars: p.bars.filter((b) => b.t >= start),
      ...(since + MINUTE < frame.profileAt ? { profile: p.profile } : {}),
    })),
  };
}
export function mergeDepth(old: DepthFrame | undefined, update: DepthFrame): DepthFrame {
  if (
    !old ||
    old.interval !== update.interval ||
    old.symbol !== update.symbol ||
    old.tapeEnabled !== update.tapeEnabled
  )
    return update;
  return {
    ...update,
    panels: update.panels.map((p) => {
      const prev = old.panels.find((q) => q.exchange === p.exchange);
      if (!prev || !p.bars.length) return p;
      const bars = prev.bars
        .filter((b) => b.t < p.bars[0].t)
        .concat(p.bars)
        .slice(-WINDOW);
      return { ...p, bars, profile: p.profile ?? prev.profile };
    }),
  };
}
