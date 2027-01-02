import type { Candle } from "./exitAnalysis";

const TF_MS = {
  "1m": 60_000,
  "5m": 300_000,
  "15m": 900_000,
  "1h": 3_600_000,
  "4h": 14_400_000,
  "1d": 86_400_000,
};

function pickTimeframe(spanMs: number): keyof typeof TF_MS {
  if (spanMs < 3 * 3_600_000) return "1m";
  if (spanMs < 12 * 3_600_000) return "5m";
  if (spanMs < 2 * 86_400_000) return "15m";
  if (spanMs < 10 * 86_400_000) return "1h";
  if (spanMs < 60 * 86_400_000) return "4h";
  return "1d";
}

// The chart gets extra bars on either side. Both consumers must use the
// same interval to decide which bars fall entirely inside the position.
export function candleWindow(from: number, to: number) {
  const durationMs = Math.max(to - from, 60_000);
  const pad = Math.max(durationMs * 0.3, 30 * 60_000);
  const start = from - pad;
  const end = to + pad;
  const span = end - start;
  const tf = pickTimeframe(span);
  const limit = Math.min(500, Math.ceil(span / TF_MS[tf]) + 5);
  return { start, end, tf, limit, interval: TF_MS[tf] };
}

export function holdingCandles(candles: Candle[], from: number, to: number): Candle[] {
  const { interval } = candleWindow(from, to);
  const held = candles.filter(c => c.t >= from && c.t + interval <= to);
  // A truncated exchange response can look perfectly plausible. Neither a
  // missing edge nor a gap in the middle can safely supply the extrema.
  if (!held.length || held[0].t - from >= interval || to - held[held.length - 1].t >= 2 * interval) return [];
  if (held.some((bar, i) => i > 0 && bar.t - held[i - 1].t !== interval)) return [];
  return held;
}
