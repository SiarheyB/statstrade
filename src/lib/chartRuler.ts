type Quote = {
  t: number;
  o?: number;
  h?: number;
  l?: number;
  c?: number;
  price?: readonly number[] | null;
};

export type RulerPlot = {
  bars: readonly Quote[];
  width: number;
  height: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
  min: number;
  max: number;
  /** Centre of the rendered bar, including the chart's own session compression. */
  x: (index: number) => number;
  /** Time charts can project into empty slots beyond the loaded series. */
  step?: number;
};

export type Anchor = { t: number; price: number };

// Feeds supply OHLC but no exchange tick metadata. Sample only on the first
// click and freeze precision until dismissal, even if the latest quote changes.
export function priceDigits(bars: readonly Quote[]) {
  let digits = 0;
  for (let i = bars.length - 1; i >= Math.max(0, bars.length - 32); i--) {
    const b = bars[i];
    for (const p of b.price ?? [b.o, b.h, b.l, b.c]) {
      if (p == null || !Number.isFinite(p)) continue;
      const decimals = p.toFixed(8).split(".")[1]?.replace(/0+$/, "").length ?? 0;
      digits = Math.max(digits, decimals);
    }
  }
  return digits || 2;
}

function nearest(n: number, value: (i: number) => number, target: number) {
  let lo = 0, hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (value(mid) < target) lo = mid + 1;
    else hi = mid;
  }
  return lo && target - value(lo - 1) < value(lo) - target ? lo - 1 : lo;
}

function slot(p: RulerPlot, value: (i: number) => number, target: number, stride: number) {
  const last = p.bars.length - 1;
  if (p.step && stride > 0) {
    if (target < value(0)) return Math.round((target - value(0)) / stride);
    if (target > value(last)) return last + Math.round((target - value(last)) / stride);
  }
  return nearest(last + 1, value, target);
}

function stride(p: RulerPlot) {
  return p.bars.length > 1 ? p.x(1) - p.x(0) : 0;
}

export function pointAt(p: RulerPlot, x: number, y: number, digits: number): Anchor {
  const index = slot(p, p.x, Math.min(p.right, Math.max(p.left, x)), stride(p));
  const inside = Math.min(p.bars.length - 1, Math.max(0, index));
  const t = p.bars[inside].t + (index - inside) * (p.step ?? 0);
  const fraction = Math.max(0, Math.min(1, (y - p.top) / (p.bottom - p.top)));
  const price = p.max - fraction * (p.max - p.min);
  return { t, price: Math.round(price * 10 ** digits) / 10 ** digits };
}

// Store time/price, never pixel positions or array offsets. Prepending candles,
// changing scale and a market closure must not move either anchor to another bar.
export function measure(p: RulerPlot, a: Anchor, b: Anchor, digits: number) {
  const index = (t: number) => slot(p, i => p.bars[i].t, t, p.step ?? 0);
  const x = (i: number) => {
    const inside = Math.max(0, Math.min(i, p.bars.length - 1));
    return p.x(inside) + (i - inside) * stride(p);
  };
  const y = (price: number) => p.top + (p.max - price) / (p.max - p.min) * (p.bottom - p.top);
  const start = index(a.t), end = index(b.t);
  const scale = 10 ** digits;
  const ticks = Math.round(b.price * scale) - Math.round(a.price * scale);
  return {
    x0: x(start), y0: y(a.price), x1: x(end), y1: y(b.price),
    ticks, digits, change: ticks / scale, percent: a.price ? ticks / scale / a.price * 100 : null,
    bars: end - start, elapsed: b.t - a.t,
  };
}

function duration(ms: number, ru: boolean) {
  const labels = ru ? ["д", "ч", "м", "с"] : ["d", "h", "m", "s"];
  let seconds = Math.round(Math.abs(ms) / 1000);
  if (!seconds) return "0" + labels[2];
  const parts: string[] = [];
  [86400, 3600, 60, 1].forEach((unit, i) => {
    const count = Math.floor(seconds / unit);
    if (count) parts.push(count + labels[i]);
    seconds %= unit;
  });
  return (ms < 0 ? "-" : "") + parts.join(" ");
}

export function formatRuler(r: ReturnType<typeof measure>, locale: "ru" | "en") {
  const ru = locale === "ru";
  const decimal = (n: number, digits: number) => {
    const s = n.toFixed(digits);
    return ru ? s.replace(".", ",") : s;
  };
  const pct = r.percent === null ? "—" : decimal(r.percent, 2) + "%";
  return [
    decimal(r.change, r.digits) + " (" + pct + ") " + r.ticks,
    (ru ? "Бары: " : "Bars: ") + r.bars + ", " + duration(r.elapsed, ru),
  ];
}
