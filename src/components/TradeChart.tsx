"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChartRuler } from "@/components/ChartRuler";
import type { SerializedTrade } from "@/lib/types";
import { fmtPrice, fmtPct } from "@/lib/format";
import { useI18n } from "@/lib/i18n/provider";
import { computeExitAnalysis, candlesLookReal } from "@/lib/analytics/exitAnalysis";
import { Term } from "@/components/Term";

type Candle = { t: number; o: number; h: number; l: number; c: number };

// Module-level caches so re-hovering the same trade doesn't refetch.
const candleCache = new Map<string, Candle[]>();
const noRealData = new Set<string>();

const PROFIT = "#16c784";
const LOSS = "#ea3943";
const AXIS = "#5c6577";
const GRID = "#242b3a";
const ENTRY = "#e7eaf0";
const SL_COLOR = "#f0b90b";
const BEST_COLOR = "#8b5cf6";
const PARTIAL_CLOSE = "#f5c542"; // yellow for partial position closes

// SVG layout (viewBox units; container keeps the aspect ratio).
const W = 336;
const H = 168;
const PAD_L = 48;
const PAD_R = 8;
const PAD_T = 10;
const PAD_B = 8;
const PLOT_W = W - PAD_L - PAD_R;
const PLOT_H = H - PAD_T - PAD_B;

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

// Illustrative OHLC candles from entry to exit (until/if real candles load).
function buildSchematic(trade: SerializedTrade): Candle[] {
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

function isForex(market: string): boolean {
  return market === "forex" || market === "metal" || market === "cfd";
}

export function TradeChart({ trade }: { trade: SerializedTrade }) {
  const { t, locale = "ru" } = useI18n();
  const svgRef = useRef<SVGSVGElement>(null);

  const schematic = useMemo(() => buildSchematic(trade), [trade]);
  const [data, setData] = useState<Candle[] | null>(
    () => candleCache.get(trade.id) ?? null,
  );
  const [real, setReal] = useState(candleCache.has(trade.id));
  const [loading, setLoading] = useState(!candleCache.has(trade.id));
  const [partialFills, setPartialFills] = useState<{
    price: number; amount: number; time: number; realizedPnl: number | null;
  }[]>([]);

  const entryT = new Date(trade.entryTime).getTime();
  const exitT = new Date(trade.exitTime).getTime();

  useEffect(() => {
    // Forex/CFD markets don't have real candle data — skip fetching.
    if (isForex(trade.market)) {
      noRealData.add(trade.id);
      setReal(false);
      setLoading(false);
      return;
    }
    if (candleCache.has(trade.id)) {
      setData(candleCache.get(trade.id)!);
      setReal(true);
      setLoading(false);
      return;
    }
    if (noRealData.has(trade.id)) {
      setReal(false);
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    const params = new URLSearchParams({
      exchange: trade.exchange,
      symbol: trade.symbol,
      market: trade.market,
      from: String(entryT),
      to: String(exitT),
    });
    fetch(`/api/trade-chart?${params}`)
      .then((r) => r.json())
      .then((j: { candles?: number[][] }) => {
        if (!active) return;
        if (j.candles) {
          const cs: Candle[] = j.candles.map((c) => ({
            t: c[0],
            o: c[1],
            h: c[2],
            l: c[3],
            c: c[4],
          }));
          if (candlesLookReal(cs, trade.entryPrice, trade.exitPrice)) {
            candleCache.set(trade.id, cs);
            setData(cs);
            setReal(true);
            setLoading(false);
            return;
          }
        }
        noRealData.add(trade.id);
        setReal(false);
        setLoading(false);
      })
      .catch(() => {
        if (active) {
          noRealData.add(trade.id);
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trade.id, trade.market]);

  // Fetch partial closes (exit fills) for this trade
  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({
      accountId: trade.accountId,
      symbol: trade.symbol,
      market: trade.market,
      side: trade.side,
      from: trade.entryTime,
      to: trade.exitTime,
    });
    fetch(`/api/trade-fills?${params}`)
      .then((r) => r.json())
      .then((j: { fills?: { price: number; amount: number; time: number; realizedPnl: number | null }[] }) => {
        if (!active || !j.fills) return;
        // Если 1 филл — это полное закрытие, частичных нет.
        // Если 2+ филла — последний это полное закрытие, остальные частичные.
        setPartialFills(j.fills.length > 1 ? j.fills.slice(0, -1) : []);
      })
      .catch(() => {});
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trade.id]);

  // Пока реальные свечи грузятся — НЕ показываем схематичную заглушку (она
  // выглядела как «непонятные свечи»); вместо этого плейсхолдер «Загрузка…».
  if (loading) {
    return (
      <div
        style={{ height: H }}
        className="w-full flex items-center justify-center gap-2 text-xs text-faint"
      >
        <span className="h-3 w-3 rounded-full border-2 border-faint/40 border-t-accent animate-spin" />
        {t("trades.chart.loading")}
      </div>
    );
  }

  // Forex/CFD — no real candle data available, show a stylised placeholder.
  if (isForex(trade.market)) {
    return (
      <div style={{ height: H }} className="w-full relative overflow-hidden">
        <svg viewBox={`0 0 ${W} ${H}`} width="100%" height="100%" className="absolute inset-0">
          <defs>
            <linearGradient id="fade" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#242b3a" stopOpacity="0.3" />
              <stop offset="100%" stopColor="#242b3a" stopOpacity="0.05" />
            </linearGradient>
          </defs>
          {/* Grid lines */}
          {[0.2, 0.4, 0.5, 0.6, 0.8].map((f, i) => (
            <line key={i} x1={PAD_L} x2={W - PAD_R} y1={H * f} y2={H * f} stroke={GRID} strokeDasharray="3 3" strokeOpacity={0.5} />
          ))}
          {/* Faint decorative candles */}
          {Array.from({ length: 14 }, (_, i) => {
            const x = PAD_L + 20 + i * 22;
            const h = 30 + ((i * 7 + i * i) % 50);
            const up = i % 3 !== 0;
            const color = up ? PROFIT : LOSS;
            return (
              <g key={i} opacity={0.15}>
                <line x1={x} x2={x} y1={H * 0.2} y2={H * 0.2 + h} stroke={color} strokeWidth={1.5} />
                <rect x={x - 4} y={H * 0.2 + (up ? 0 : h - 12)} width={8} height={12} fill={color} rx={1} />
              </g>
            );
          })}
          {/* Fade overlay at bottom */}
          <rect x={0} y={H * 0.55} width={W} height={H * 0.45} fill="url(#fade)" />
          {/* Centered notice */}
          <g>
            <rect x={W / 2 - 140} y={H / 2 - 28} width={280} height={56} rx={12} fill="#1a1f2e" opacity={0.92} />
            <text x={W / 2} y={H / 2 - 8} textAnchor="middle" fill="#5c6577" fontSize={22} fontFamily="sans-serif">📊</text>
            <text x={W / 2} y={H / 2 + 18} textAnchor="middle" fill="#5c6577" fontSize={13} fontFamily="sans-serif" fontWeight="500">
              {t("trades.chart.forexUnavailable")}
            </text>
          </g>
        </svg>
      </div>
    );
  }

  const candles = real && data ? data : schematic;
  const sl = trade.stopLoss ?? null;
  // MFE/MAE only makes sense against real market candles — on the schematic
  // fallback the wicks are fabricated, so "best exit" would be meaningless.
  const exitAnalysis =
    real && data ? computeExitAnalysis(data, trade.side, trade.entryPrice, trade.exitPrice) : null;
  // Index of the candle where the best price actually occurred — the line
  // is a flat reference level, but without this the chart can read as if
  // the best price was already there at the start (i.e. before entry).
  const bestCandleIndex =
    real && data && exitAnalysis
      ? (trade.side === "long"
          ? data.reduce((bi, c, i) => (c.h > data[bi].h ? i : bi), 0)
          : data.reduce((bi, c, i) => (c.l < data[bi].l ? i : bi), 0))
      : null;

  // Y domain over highs/lows plus markers (entry, exit, stop).
  const ys = [
    ...candles.map((c) => c.h),
    ...candles.map((c) => c.l),
    trade.entryPrice,
    trade.exitPrice,
    ...(sl != null ? [sl] : []),
  ];
  const lo = Math.min(...ys);
  const hi = Math.max(...ys);
  const range = hi - lo || hi * 0.01 || 1;
  const dLo = lo - range * 0.06;
  const dHi = hi + range * 0.06;

  const n = candles.length;
  const slot = PLOT_W / n;
  const bodyW = Math.max(0.6, Math.min(slot * 0.65, 9));
  const t0 = candles[0].t;
  const tN = candles[n - 1].t;

  const y = (p: number) => PAD_T + (1 - (p - dLo) / (dHi - dLo)) * PLOT_H;
  const cx = (i: number) => PAD_L + slot * (i + 0.5);
  const timeX = (t: number) => {
    const frac = tN > t0 ? (t - t0) / (tN - t0) : 0;
    return PAD_L + slot * (frac * (n - 1) + 0.5);
  };

  // Y axis ticks
  const ticks = [dLo, (dLo + dHi) / 2, dHi];

  return (
    <div>
      <div style={{ height: H }} className="w-full relative">
        <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} width="100%" height="100%" preserveAspectRatio="none">
          {/* gridlines + y labels */}
          {ticks.map((p, i) => (
            <g key={i}>
              <line
                x1={PAD_L}
                x2={W - PAD_R}
                y1={y(p)}
                y2={y(p)}
                stroke={GRID}
                strokeDasharray="3 3"
              />
              <text x={PAD_L - 5} y={y(p) + 3} textAnchor="end" fill={AXIS} fontSize={9}>
                {fmtPrice(p)}
              </text>
            </g>
          ))}

          {/* candles */}
          {candles.map((c, i) => {
            const up = c.c >= c.o;
            const color = up ? PROFIT : LOSS;
            const x = cx(i);
            const yo = y(c.o);
            const yc = y(c.c);
            const bodyTop = Math.min(yo, yc);
            const bodyH = Math.max(1, Math.abs(yc - yo));
            return (
              <g key={i}>
                <line x1={x} x2={x} y1={y(c.h)} y2={y(c.l)} stroke={color} strokeWidth={1} />
                <rect
                  x={x - bodyW / 2}
                  y={bodyTop}
                  width={bodyW}
                  height={bodyH}
                  fill={color}
                />
              </g>
            );
          })}

          {/* stop-loss line */}
          {sl != null && (
            <g>
              <line
                x1={PAD_L}
                x2={W - PAD_R}
                y1={y(sl)}
                y2={y(sl)}
                stroke={SL_COLOR}
                strokeWidth={1}
                strokeDasharray="4 3"
              />
              <text x={W - PAD_R} y={y(sl) - 3} textAnchor="end" fill={SL_COLOR} fontSize={9}>
                SL {fmtPrice(sl)}
              </text>
            </g>
          )}

          {/* best-exit line (MFE) — the theoretical "perfect exit" price.
              Drawn only from the candle where it actually happened onward
              (not from the chart's left edge), with a marker dot at that
              point in time, so it can't read as "already there at entry". */}
          {exitAnalysis && bestCandleIndex != null && (
            <g>
              <line
                x1={cx(bestCandleIndex)}
                x2={W - PAD_R}
                y1={y(exitAnalysis.bestPrice)}
                y2={y(exitAnalysis.bestPrice)}
                stroke={BEST_COLOR}
                strokeWidth={1}
                strokeDasharray="2 2"
              />
              <circle cx={cx(bestCandleIndex)} cy={y(exitAnalysis.bestPrice)} r={2.5} fill={BEST_COLOR} />
              <text x={W - PAD_R} y={y(exitAnalysis.bestPrice) - 3} textAnchor="end" fill={BEST_COLOR} fontSize={9}>
                {t("trades.chart.best")} {fmtPrice(exitAnalysis.bestPrice)}
              </text>
            </g>
          )}

          {/* entry / exit markers */}
          <circle cx={timeX(entryT)} cy={y(trade.entryPrice)} r={3.5} fill={ENTRY} stroke="#0b0e13" strokeWidth={1} />
          <circle cx={timeX(exitT)} cy={y(trade.exitPrice)} r={3.5} fill={PROFIT} stroke="#0b0e13" strokeWidth={1} />

          {/* partial close markers (yellow) — each exit fill is a partial position close */}
          {partialFills.map((pf, i) => (
            <circle
              key={i}
              cx={timeX(pf.time)}
              cy={y(pf.price)}
              r={3.5}
              fill={PARTIAL_CLOSE}
              stroke="#0b0e13"
              strokeWidth={1}
            />
          ))}
        </svg>
        {real && <ChartRuler key={trade.id} target={svgRef} locale={locale}
          plot={{
            bars: candles, width: W, height: H, left: PAD_L, right: PAD_L + PLOT_W,
            top: PAD_T, bottom: PAD_T + PLOT_H, min: dLo, max: dHi, x: cx,
          }}/>}
      </div>

      <div className="mt-1 flex items-center justify-between text-[10px] text-faint">
        <span className="inline-flex items-center gap-1">
          <span className="inline-block h-2 w-2 rounded-full bg-fg" /> {t("trades.chart.entry")} {fmtPrice(trade.entryPrice)}
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="inline-block h-2 w-2 rounded-full" style={{ background: PROFIT }} /> {t("trades.chart.exit")} {fmtPrice(trade.exitPrice)}
        </span>
        {sl != null && (
          <span className="inline-flex items-center gap-1" style={{ color: SL_COLOR }}>
            SL {fmtPrice(sl)}
          </span>
        )}
        {partialFills.length > 0 && (
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-2 w-2 rounded-full" style={{ background: PARTIAL_CLOSE }} /> {t("trades.chart.partial")} ({partialFills.length})
          </span>
        )}
        <span>{loading ? t("trades.chart.loading") : real ? t("trades.chart.real") : t("trades.chart.schematic")}</span>
      </div>
      {exitAnalysis && (
        <div className="mt-1 flex items-center justify-between text-[10px] text-faint">
          <span>
            <Term name="MFE">{t("trades.chart.mfe")}</Term>{" "}
            <span className="text-profit">{fmtPct(exitAnalysis.mfePct)}</span>
          </span>
          <span>
            <Term name="MAE">{t("trades.chart.mae")}</Term>{" "}
            <span className="text-loss">{fmtPct(exitAnalysis.maePct)}</span>
          </span>
          <span>
            <Term name="Captured">{t("trades.chart.captured")}</Term>{" "}
            <span className={exitAnalysis.capturedPct >= 0 ? "text-profit" : "text-loss"}>
              {fmtPct(exitAnalysis.capturedPct, 0)}
            </span>
          </span>
        </div>
      )}
    </div>
  );
}
