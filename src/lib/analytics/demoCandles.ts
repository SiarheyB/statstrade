import type { Candle } from "./exitAnalysis";

export const DEMO_TRADE_ID_PREFIX = "demo-";

type ChartTrade = {
  id: string;
  entryTime: string | Date;
  exitTime: string | Date;
  entryPrice: number;
  exitPrice: number;
};

// Deterministic PRNG seeded from the trade id (stable across re-renders).
function seeded(id: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return () => {
    h += 0x6d2b79f5;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Only a model. Never use these candles to calculate metrics for real trades.
export function buildSchematic(trade: ChartTrade): Candle[] {
  const t0 = new Date(trade.entryTime).getTime();
  const t1 = new Date(trade.exitTime).getTime();
  const rng = seeded(trade.id);
  const n = 20;
  const amp = Math.abs(trade.exitPrice - trade.entryPrice) || trade.entryPrice * 0.01;
  const candles: Candle[] = [];
  let prevClose = trade.entryPrice;
  for (let i = 0; i < n; i++) {
    const f = (i + 1) / n;
    const target = trade.entryPrice + (trade.exitPrice - trade.entryPrice) * f;
    const wobble = Math.sin(f * Math.PI) * (rng() - 0.5) * amp * 0.8;
    const close = i === n - 1 ? trade.exitPrice : target + wobble;
    const open = i === 0 ? trade.entryPrice : prevClose;
    const wick = (0.0015 + rng() * 0.003) * Math.max(open, close);
    candles.push({
      t: t0 + ((t1 - t0) * i) / (n - 1),
      o: open,
      c: close,
      h: Math.max(open, close) + wick,
      l: Math.min(open, close) - wick,
    });
    prevClose = close;
  }
  return candles;
}
