import { EXCHANGES, MINUTE, MIN_SAMPLES, SYMBOLS, INTERVALS, MINUTES, type Panel, type Interval } from "@/lib/depth";
import { prefString } from "@/lib/chartPrefs";
import type { Theme } from "@/lib/theme";
import type { DeltaSeries, ObHeatmap } from "@/lib/orderflow";
import { defaults, flowValues, modes, zones } from "./depth/renderDepth";

export const indicators = ["cvd", ...modes, "imbalance", "one", "eight"] as const;
export type Indicator = (typeof indicators)[number];
export const needsDepth = (mode: Indicator) => ["tradeDelta", "imbalance", "one", "eight"].includes(mode);
export function availableIndicators(depth: boolean, tape: boolean, imbalance: boolean) {
  return indicators.filter(mode => {
    if (mode === "cvd") return true;
    if (needsDepth(mode) && !depth) return false;
    if (mode === "imbalance") return imbalance;
    return mode === "one" || mode === "eight" || tape;
  });
}
export function marketSupport(symbol: string, exchange: string, range: string) {
  const market = !!prefString(symbol, SYMBOLS) && !!prefString(exchange, EXCHANGES);
  return { market, interval: market ? prefString(range, INTERVALS) : null };
}

// Older, valid zones must not conceal a current gap. The open candle
// is deliberately excluded even when it already contains observations.
export function depthHealth(bars: Panel["bars"], interval: Interval, minute: number, showObserved = false) {
  const end = minute + MINUTE;
  const step = MINUTES[interval] * MINUTE;
  const latest = bars.at(-1);
  const closed = latest && latest.t + step > end ? bars.at(-2) : latest;
  if (!closed?.levels) {
    if (latest?.levels && !bars.slice(0,-1).some(b => b.levels))
      return { kind: "warm", n: latest.history } as const;
    return { kind: "missing" } as const;
  }
  if (closed.inner || closed.z?.some(z => z !== null) || (showObserved && closed.observed)) return null;
  if (!closed.mask && (!closed.history || !closed.z)) return { kind: "partial" } as const;
  if (closed.history < MIN_SAMPLES) return { kind: "warm", n: closed.history } as const;
  return { kind: "stable" } as const;
}

export function mapPrefs(p: Record<string, unknown> = {}) {
  const d = p.depth && typeof p.depth === "object" ? (p.depth as Record<string, unknown>) : {};
  const { colors, bands } = d;
  return {
    filters: p.filters !== false,
    indicator: prefString(p.indicator, indicators) ?? ("cvd" as Indicator),
    cumulative: p.cumulative === true,
    depth: {
      visible: d.visible !== false,
      observed: d.observed !== false,
      profile: d.profile === true,
      threshold:
        typeof d.threshold === "number" && d.threshold >= 1 && d.threshold <= 6
          ? d.threshold
          : defaults.threshold,
      opacity:
        typeof d.opacity === "number" && d.opacity >= 0 && d.opacity <= 100 ? d.opacity : defaults.opacity,
      bands: defaults.bands.map((_, i) => !Array.isArray(bands) || bands[i] !== false),
      // Empty entries follow the active theme. Only explicit overrides are persisted.
      colors: defaults.colors.map((_, i) =>
        Array.isArray(colors) && typeof colors[i] === "string" && /^#[0-9a-f]{6}$/i.test(colors[i])
          ? String(colors[i])
          : "",
      ),
    },
  };
}
export type MapPrefs = ReturnType<typeof mapPrefs>;
export function zoneColors(theme: Theme, overrides: string[]) {
  const colors =
    theme === "light"
      ? ["#00805c", "#b86400", "#d62b4d", "#166bd5"]
      : ["#36d9a1", "#f7b842", "#fb5b78", "#52a9ff"];
  return colors.map((color, i) => overrides[i] || color);
}

export function mapZones(
  panel: Panel | undefined,
  interval: Interval | null,
  settings: MapPrefs["depth"],
  theme: Theme,
) {
  if (!interval || !panel || !settings.visible || !settings.opacity) return [];
  const opts = { ...defaults, ...settings, colors: zoneColors(theme, settings.colors) };
  const step = MINUTES[interval] * MINUTE;
  return panel.bars.flatMap((bar) =>
    zones(bar, opts).map((zone) => ({
      ...zone,
      volume: bar.inner?.[zone.band]?.[1] ?? bar.levels?.[zone.band] ?? null,
      start: bar.t,
      end: bar.t + step,
    })),
  );
}
export type MapZone = ReturnType<typeof mapZones>[number];

// The API timestamps are bucket centers. Both the raster and its hit test
// must use outer edges to line up with the tape and the price candles.
export function columnBounds(times: number[]): [number, number] {
  const first = times[0] ?? 0;
  const last = times.at(-1) ?? first;
  const half = times.length > 1 ? (last - first) / (2 * (times.length - 1)) : 0.5;
  return [first - half, last + half];
}

type WallGrid = Pick<ObHeatmap, "times" | "grid" | "priceMin" | "priceMax" | "maxVal" | "midpoints" | "cols" | "bins">;

/** Match the raster's half-open cells and choose the side by bin centre, just as buildOffscreen does. */
export function wallAt(hm: WallGrid, time: number, price: number, threshold: number) {
  const [start, end] = columnBounds(hm.times);
  if (time < start || time >= end || price < hm.priceMin || price >= hm.priceMax || !hm.maxVal) return;
  const col = Math.floor((time - start) / (end - start) * hm.cols);
  const step = (hm.priceMax - hm.priceMin) / hm.bins;
  const bin = Math.floor((price - hm.priceMin) / step);
  const volume = hm.grid[col]?.[bin];
  if (!(volume > 0) || volume / hm.maxVal < threshold) return;
  const mid = hm.midpoints?.[col];
  const centre = hm.priceMin + (bin + .5) * step;
  const side = !mid ? undefined : centre < mid ? "bid" as const : "ask" as const;
  return {volume, side, price:centre};
}

export function histogram(
  mode: Indicator,
  cumulative: boolean,
  series: DeltaSeries | null,
  panel: Panel | undefined,
  interval: Interval | null,
) {
  if (mode === "tradeDelta" && panel && interval) {
    const step = MINUTES[interval] * MINUTE;
    return {
      step,
      times: panel.bars.map((b) => b.t + step / 2),
      values: flowValues(panel.bars, mode, cumulative),
    };
  }
  if (!series || !["volume", "delta", "trades"].includes(mode)) return null;
  let sum = 0;
  const { times, buy, sell, trades, delta } = series;
  const values = times.map((_, i) => {
    const value = mode === "volume" ? buy[i] + sell[i] : mode === "delta" ? delta[i] : trades?.[i];
    if (value == null || !Number.isFinite(value)) {
      sum = 0;
      return null;
    }
    sum += value;
    return cumulative ? sum : value;
  });
  return { times, step: times[1] - times[0] || 1, values };
}
