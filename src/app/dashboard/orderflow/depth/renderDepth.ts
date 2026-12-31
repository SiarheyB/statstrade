import { BANDS, INNER_BANDS, imbalance, notional, type DepthBar, type Panel } from "@/lib/depth";
import { ianaFor, type TimezoneId } from "@/lib/timezone";
import type { PriceRange } from "./viewport";

export const modes = ["volume", "delta", "trades", "tradeDelta"] as const;
export type Mode = (typeof modes)[number];
export const defaults = {
  threshold: 3,
  opacity: 85,
  visible: true,
  profile: true,
  indicators: true,
  cumulative: false,
  mode: "delta" as Mode,
  bands: BANDS.map(() => true),
  colors: ["#00ea71", "#ffb212", "#ff353b", "#00c8ee"],
};
export type Settings = typeof defaults;
export const up = "#34dbad",
  down = "#ff6379",
  bid = "#3bdf7b",
  ask = "#ff495d";
export function short(n: number | null) {
  if (n == null) return "—";
  const a = Math.abs(n);
  const unit = a >= 1e9 ? 1e9 : a >= 1e6 ? 1e6 : a >= 1e3 ? 1e3 : 1;
  return String(+(n / unit).toFixed(2)) + (unit === 1e9 ? "B" : unit === 1e6 ? "M" : unit === 1e3 ? "K" : "");
}
export function zones(bar: DepthBar, settings: Settings & { observed?: boolean }) {
  const result: { inner: number; outer: number; color: string; z: number; band: number; observed?: boolean }[] = [];
  if (!settings.visible || !bar.price || !bar.z) return result;
  const close = bar.price[3];
  for (const [k, full] of bar.z.entries()) {
    const verified = full ?? bar.inner?.[k]?.[0];
    const z = verified ?? (settings.observed ? bar.observed?.[k] : undefined);
    const band = k % 7;
    if (z == null || Math.abs(z) < settings.threshold || !settings.bands[band]) continue;
    const sign = k < 7 ? -1 : 1;
    const inner = close * (1 + (sign * (BANDS[band - 1] ?? 0)) / 100);
    const narrow = full === null && verified != null;
    const outer = close * (1 + (sign * (narrow ? INNER_BANDS[band] : BANDS[band])) / 100);
    const color = settings.colors[(k < 7 ? 0 : 2) + (z < 0 ? 1 : 0)];
    result.push({ inner, outer, z, color, band: k, observed: verified == null });
  }
  return result;
}

export function flowValues(bars: DepthBar[], mode: Mode, cumulative: boolean) {
  let sum = 0;
  return bars.map(({ flow, tradeDelta }) => {
    if (!flow || (mode === "tradeDelta" && tradeDelta === null)) {
      sum = 0;
      return null;
    }
    const [buy, sell, count] = flow;
    const x =
      mode === "delta"
        ? buy - sell
        : mode === "volume"
          ? buy + sell
          : mode === "tradeDelta"
            ? tradeDelta!
            : count;
    sum += x;
    return cumulative ? sum : x;
  });
}
type StudyAccess = { tapeEnabled?: boolean; imbalanceEnabled?: boolean };

export function geometry(
  w: number,
  h: number,
  n: number,
  profile: boolean,
  { span, shift } = { span: n, shift: 0 },
  indicators = true,
  access: StudyAccess = {},
) {
  const left = profile ? Math.round(Math.min(w * 0.095, 72)) : 6;
  const right = w - (w < 440 ? 59 : 70);
  const dx = Math.max(1, right - left) / span;
  const x = (i: number) => left + dx * (i + shift + 0.5);
  const index = (px: number) => {
    const i = Math.floor((px - left) / dx - shift);
    return px < left || px >= right || i < 0 || i >= n ? null : i;
  };
  const bottom = h - 23;
  const strip = indicators ? Math.floor(bottom * 0.118) : 0;
  const heat = access.imbalanceEnabled === false ? 0 : Math.floor(strip * 0.94);
  const flow = access.tapeEnabled === false ? 0 : strip;
  const price = bottom - strip * 2 - heat - flow;
  return {
    w,
    h,
    left,
    right,
    dx,
    x,
    index,
    bottom,
    price,
    flow: price,
    heat: price + flow,
    one: bottom - 2 * strip,
    eight: bottom - strip,
  };
}
export function chartModel(
  panel: Panel,
  settings: Settings,
  w: number,
  h: number,
  view?: { span: number; shift: number },
  manual?: PriceRange,
  access: StudyAccess = {},
) {
  const { bars } = panel;
  const g = geometry(w, h, bars.length, settings.profile, view, settings.indicators, access);
  const regions = bars.map((b) => zones(b, settings));
  const extrema = bars.flatMap((b, i) =>
    b.price ? [b.price[1], b.price[2], ...regions[i].map((z) => z.outer)] : [],
  );
  const low = extrema.length ? Math.min(...extrema) : 0;
  const high = extrema.length ? Math.max(...extrema) : 1;
  const padding = Math.max((high - low) * 0.055, high * 0.0003, 0.01);
  const min = manual?.min ?? low - padding,
    max = manual?.max ?? high + padding;
  const top = 30;
  const y = (p: number) => top + ((max - p) / (max - min)) * (g.price - top - 5);
  const priceAt = (py: number) => max - ((py - top) / (g.price - top - 5)) * (max - min);
  const flows = g.heat > g.flow ? flowValues(bars, settings.mode, settings.cumulative) : [];
  const curves = !settings.indicators
    ? []
    : ([3, 6] as const).map((last) => bars.map((b) => [notional(b, 0, last), notional(b, 1, last)]));
  return {
    g,
    y,
    min,
    max,
    priceAt,
    flows,
    curves,
    bars,
    profile: panel.profile ?? [],
    regions,
    settings,
    hasPrices: !!extrema.length,
  };
}

type Model = ReturnType<typeof chartModel>;
const grid = "#292c32",
  ink = "#a3a9b5";
function formatters(timeZone: string | undefined) {
  const dayFormat = new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "2-digit", timeZone });
  const timeFormat = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone });
  return { timeZone, dayFormat, timeFormat };
}
let cached: ReturnType<typeof formatters> | undefined;
export function timeLabels(bars: DepthBar[], g: Model["g"], timezone: TimezoneId) {
  if (!bars.length) return [];
  const timeZone = ianaFor(timezone);
  if (!cached || cached.timeZone !== timeZone) cached = formatters(timeZone);
  const { dayFormat, timeFormat } = cached;
  const minStep = Math.ceil(78 / g.dx);
  const step = [1, 2, 3, 4, 6, 8, 12, 24, 48, 72, 96, 120].find((n) => n >= minStep) ?? minStep;
  // Align to calendar slots, not the changing left edge of the visible slice.
  const interval = bars.length > 1 ? bars[1].t - bars[0].t : 1;
  const first = (step - (Math.floor(bars[0].t / interval) % step)) % step;
  const ticks = [];
  let prev = "";
  for (let i = first; i < bars.length; i += step) {
    if (g.x(i) < g.left + 16 || g.x(i) > g.right - 16) continue;
    const date = dayFormat.format(bars[i].t).replace("/", ".");
    const label =
      prev !== date && (prev || bars.at(-1)!.t - bars[0].t >= 86400000) ? date : timeFormat.format(bars[i].t);
    ticks.push({ i, label });
    prev = date;
  }
  return ticks;
}
export function paint(ctx: CanvasRenderingContext2D, m: Model, timezone: TimezoneId) {
  const { g, y, min, max, flows, curves, bars, profile, regions, settings } = m;
  const { w, h, left, right, x, dx } = g;
  const box = (x: number, y: number, width: number, height: number, color: string | CanvasGradient) => {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, width, height);
  };
  const hair = (x: number, y: number, width: number, height: number, color = grid) =>
    box(Math.round(x), Math.round(y), width, height, color);
  const label = (str: string, px: number, py: number, color = ink, align: CanvasTextAlign = "left") => {
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(str, px, py);
  };
  const badge = (s: string, py: number, color: string) => {
    const y = Math.max(9, Math.min(h - 9, py));
    box(right + 1, y - 8, w - right - 2, 16, color);
    label(s, (w + right) / 2, y, "#060a10", "center");
  };
  ctx.font = (w < 440 ? "10" : "11") + "px ui-monospace, Menlo, monospace";
  ctx.textBaseline = "middle";
  box(0, 0, w, h, "#0c0d0f");
  for (const a of [g.flow, g.heat, g.one, g.eight, g.bottom]) hair(0, a, w, 1, "#383b43");
  for (const a of [left, right]) hair(a, 0, 1, g.bottom);
  for (const tick of timeLabels(bars, g, timezone)) {
    const { i } = tick;
    hair(x(i), 0, 1, g.bottom);
    label(tick.label, x(i), h - 11, ink, "center");
  }
  const clip = (top: number, bottom: number) => {
    ctx.save();
    ctx.beginPath();
    ctx.rect(left, top, Math.max(0, right - left), bottom - top);
    ctx.clip();
  };
  const last = bars.at(-1)?.price;
  if (m.hasPrices) {
    const unit = Math.pow(10, Math.floor(Math.log10((max - min) / 7)));
    const tick = [1, 2, 2.5, 5, 10].map((v) => unit * v).find((v) => v >= (max - min) / 7) ?? 10 * unit;
    for (let i = 0; i < 10; i++) {
      const p = (Math.ceil(min / tick) + i) * tick;
      if (p >= max) break;
      hair(left, y(p), right - left, 1);
      label(String(+p.toFixed(2)), w - 6, y(p), ink, "right");
    }
    // A band spans its actual price limits, even when its height is below one pixel.
    clip(0, g.price);
    regions.forEach((list, i) =>
      list.forEach((zone) => {
        const a = y(zone.inner),
          b = y(zone.outer);
        const gradient = ctx.createLinearGradient(0, a, 0, b);
        gradient.addColorStop(0, zone.color);
        gradient.addColorStop(1, zone.color + "30");
        ctx.globalAlpha =
          (settings.opacity / 100) * Math.min(1, 0.74 + 0.09 * (Math.abs(zone.z) - settings.threshold));
        box(x(i) - dx / 2, Math.min(a, b), dx + 0.25, Math.max(1.5, Math.abs(b - a)), gradient);
        ctx.globalAlpha = 1;
      }),
    );
    ctx.restore();
    if (settings.profile) {
      const shown = profile.filter(([p]) => p >= min && p <= max);
      const largest = Math.max(1e-8, ...shown.map(([, d]) => Math.abs(d)));
      hair(left / 2, 0, 1, g.price);
      for (const [p, d] of shown) box(left / 2, y(p), (d / largest) * (left / 2 - 2), 2, d > 0 ? up : down);
    }
    clip(0, g.price);
    bars.forEach((b, i) => {
      if (!b.price) return;
      const [o, hi, lo, c] = b.price,
        color = c >= o ? up : down;
      const px = Math.round(x(i)),
        wing = Math.max(1, Math.floor(dx * 0.35));
      hair(px, y(hi), 1, Math.max(1, y(lo) - y(hi)), "#c4c6cc");
      hair(px - wing, y(o), wing, 1.5, color);
      hair(px + 1, y(c), wing, 1.5, color);
    });
    ctx.restore();
    if (last && y(last[3]) >= 0 && y(last[3]) < g.price) {
      const py = y(last[3]),
        color = last[3] >= last[0] ? up : down;
      for (let j = left; j < right; j += 5) hair(j, py, 2, 1, color + "95");
      badge(last[3].toFixed(2), Math.min(g.price - 9, py), color);
    }
  }

  if (!settings.indicators) return;
  if (g.flow < g.heat) {
    const signed = settings.mode === "delta" || settings.mode === "tradeDelta";
    const flowMax = Math.max(1e-12, ...flows.map((n) => Math.abs(n ?? 0)));
    const flowTop = g.flow + 27;
    const base = signed ? (flowTop + g.heat - 4) / 2 : g.heat - 4;
    hair(left, base, right - left, 1);
    clip(g.flow, g.heat);
    flows.forEach((v, i) => {
      if (v == null || v === 0) return;
      const dy = (v / flowMax) * (base - flowTop);
      box(
        x(i) - 0.41 * dx,
        base,
        Math.max(1, dx * 0.82),
        -Math.sign(v) * Math.max(1, Math.abs(dy)),
        v > 0 ? up : down,
      );
    });
    ctx.restore();
    const lastFlow = flows.at(-1);
    const flowY =
      lastFlow == null ? null : Math.min(g.heat - 9, base - (lastFlow / flowMax) * (base - flowTop));
    if (flowY === null || flowY - flowTop > 15) label(short(flowMax), w - 5, flowTop, ink, "right");
    if (signed && (flowY === null || g.heat - 8 - flowY > 15))
      label(short(-flowMax), w - 5, g.heat - 8, ink, "right");
    if (lastFlow != null && flowY != null) badge(short(lastFlow), flowY, lastFlow >= 0 ? up : down);
  }
  if (g.heat < g.one) {
    clip(g.heat, g.one);
    const rowHeight = (g.one - g.heat - 26) / 7;
    bars.forEach((b, i) =>
      BANDS.forEach((_, k) => {
        const v = imbalance(b, k);
        if (v === null) return;
        const py = g.one - 3 - (k + 1) * rowHeight;
        const complete = b.mask & (1 << k) && b.mask & (1 << (k + 7));
        ctx.globalAlpha = complete ? 1 : 0.55;
        const a = Math.min(1, Math.abs(v) / 50);
        box(
          x(i) - dx / 2,
          py,
          dx + 0.35,
          rowHeight + 0.2,
          v >= 0
            ? `rgb(${40 + 12 * a},${46 + 90 * a},${55 + 161 * a})`
            : `rgb(${40 + 205 * a},${46 + 87 * a},${55 + 12 * a})`,
        );
        ctx.globalAlpha = 1;
      }),
    );
    ctx.restore();
    label("8%", w - 6, g.heat + 27, ink, "right");
    label("0.1%", w - 6, g.one - 9, ink, "right");
  }
  curves.forEach((lines, j) => {
    const top = (j === 0 ? g.one : g.eight) + 27,
      bottom = (j === 0 ? g.eight : g.bottom) - 8;
    const values = lines.flatMap((pair) => pair.flatMap((p) => (p.value === null ? [] : [p.value])));
    if (!values.length) return;
    const hi = Math.max(...values),
      lo = Math.min(...values);
    const pad = Math.max(1, (hi - lo) * 0.08);
    const cy = (n: number) => top + ((hi + pad - n) / (hi - lo + 2 * pad)) * (bottom - top);
    const badges: { py: number; color: string; v: number }[] = [];
    clip(top - 4, bottom + 4);
    for (const side of [0, 1]) {
      const color = side === 0 ? bid : ask;
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      let active = false;
      lines.forEach((pair, i) => {
        const { value } = pair[side];
        if (value == null) {
          active = false;
          return;
        }
        if (active) ctx.lineTo(x(i), cy(value));
        else {
          ctx.moveTo(x(i), cy(value));
          box(x(i) - 1, cy(value) - 1, 2, 2, color);
        }
        active = true;
        if (i === lines.length - 1) badges.push({ py: cy(value), color, v: value });
      });
      ctx.stroke();
    }
    ctx.restore();
    badges.sort((a, b) => a.py - b.py);
    if (badges.length === 2 && badges[1].py - badges[0].py < 17) {
      badges[0].py = Math.max(top - 5, Math.min(bottom - 17, badges[0].py - 8));
      badges[1].py = badges[0].py + 17;
    }
    badges.forEach((b) => badge(short(b.v), b.py, b.color));
  });
}
