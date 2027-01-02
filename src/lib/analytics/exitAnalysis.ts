// MFE/MAE (Maximum Favorable/Adverse Excursion) and best-exit analysis for a
// single closed trade, computed from OHLC candles spanning its entry→exit
// window. Only explicitly generated demo trades may use modelled candles.

export type Candle = { t: number; o: number; h: number; l: number; c: number };
export type ExitAnalysis = {
  // Best price reachable in the trader's favor during the hold — the
  // theoretical "perfect exit".
  bestPrice: number;
  // MFE/MAE as % of entry price (always >= 0).
  mfePct: number;
  maePct: number;
  // How much of the maximum favorable move was actually captured by the real
  // exit, at most 100% because the exit price participates. Negative if the
  // trade closed worse than entry while price still moved favorably at some
  // point (rare, but shows up on losers that once were green).
  capturedPct: number;
};

export function computeExitAnalysis(
  candles: Candle[],
  side: "long" | "short",
  entryPrice: number,
  exitPrice: number,
): ExitAnalysis | null {
  if (!candles.length || ![entryPrice, exitPrice].every(p => Number.isFinite(p) && p > 0)) return null;
  if (candles.some(c => !Number.isFinite(c.h) || !Number.isFinite(c.l) || c.l <= 0 || c.h < c.l)) return null;

  const highs = candles.map((c) => c.h);
  const lows = candles.map((c) => c.l);
  const maxHigh = Math.max(entryPrice, exitPrice, ...highs);
  const minLow = Math.min(entryPrice, exitPrice, ...lows);

  const isLong = side === "long";
  const bestPrice = isLong ? maxHigh : minLow;
  const favorableExtreme = isLong ? maxHigh - entryPrice : entryPrice - minLow;
  const adverseExtreme = isLong ? entryPrice - minLow : maxHigh - entryPrice;

  const mfePct = (Math.max(0, favorableExtreme) / entryPrice) * 100;
  const maePct = (Math.max(0, adverseExtreme) / entryPrice) * 100;

  const actualMove = isLong ? exitPrice - entryPrice : entryPrice - exitPrice;
  const capturedPct = favorableExtreme > 0 ? (actualMove / favorableExtreme) * 100 : 0;

  return { bestPrice, mfePct, maePct, capturedPct };
}

// Shared "is this actually real market data" check — candles are only usable
// for MFE/MAE if the trade's own entry/exit prices fall within them (±5%).
// Used by both the single-trade hover chart (TradeChart) and the aggregate
// exit-efficiency analytics, so the two never disagree on what counts as real.
export function candlesLookReal(candles: Candle[], entryPrice: number, exitPrice: number): boolean {
  if (!candles.length) return false;
  const cMin = Math.min(...candles.map(c => c.l));
  const cMax = Math.max(...candles.map(c => c.h));
  const within = (p: number) => Number.isFinite(p) && p > 0 && p >= cMin * 0.95 && p <= cMax * 1.05;
  return within(entryPrice) && within(exitPrice);
}
