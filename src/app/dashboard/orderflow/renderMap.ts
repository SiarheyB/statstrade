import { MINUTE, BANDS, imbalance, notional, MINUTES, type Panel, type Interval } from "@/lib/depth";
import { CHART_COLORS as C, PADL, PADR, PRICE_AXIS_W, type PlotLayout } from "@/lib/candlestickChart";
import type { DeltaSeries } from "@/lib/orderflow";
import type { Theme } from "@/lib/theme";
import { short } from "./depth/renderDepth";
import { histogram, type Indicator, type MapZone } from "./mapModel";

// Assigning either canvas dimension clears its pixels and state, even for the same value.
export function prepareMapCanvas(canvas: HTMLCanvasElement) {
  const W = canvas.clientWidth;
  const H = canvas.clientHeight;
  const dpr = window.devicePixelRatio || 1;
  const width = Math.round(W * dpr);
  const height = Math.round(H * dpr);
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, W, H };
}

export function profileWidth(width: number) {
  return Math.min(PRICE_AXIS_W, Math.round(width * 0.085));
}

export function paintZones(
  ctx: CanvasRenderingContext2D,
  regions: MapZone[],
  opacity: number,
  sx: (t: number) => number,
  sy: (p: number) => number,
  layout: PlotLayout,
  hover?: { mx: number; my: number } | null,
) {
  const { plotX, plotW, plotH } = layout;
  let hovered: MapZone | undefined;
  const inside = hover && hover.mx >= plotX && hover.mx < plotX + plotW && hover.my >= 0 && hover.my < plotH;
  ctx.save();
  for (const zone of regions) {
    const x = sx(zone.start),
      end = sx(zone.end);
    if (x >= plotX + plotW || end <= plotX) continue;
    const a = sy(zone.inner),
      b = sy(zone.outer);
    if (Math.min(a, b) >= plotH || Math.max(a, b) < 0) continue;
    const y = Math.min(a, b);
    const width = Math.max(1, end - x);
    const height = Math.max(1, Math.abs(a - b));
    // Hit-test the actual painted pixels, including thin bands at low zoom.
    if (inside && hover.mx >= x && hover.mx < x + width && hover.my >= y && hover.my < y + height) {
      hovered = zone;
    }
    const strength = Math.min(0.95, 0.62 + 0.065 * Math.abs(zone.z));
    const alpha = (opacity / 100) * (hovered === zone ? 1 : strength);
    if (zone.observed) {
      // Sparse updates describe a band, not a continuous wall. Cap the work
      // to visible pixels even when zoomed into a much larger band.
      const left = Math.max(x, plotX), right = Math.min(x + width, plotX + plotW);
      const top = Math.max(0, y), bottom = Math.min(y + height, plotH);
      ctx.fillStyle = ctx.strokeStyle = zone.color;
      ctx.globalAlpha = alpha * (hovered === zone ? .32 : .15);
      ctx.fillRect(left, top, right - left, bottom - top);
      ctx.globalAlpha = alpha * .8;
      ctx.lineWidth = 1;
      ctx.beginPath();
      // Lines x+y=d, intersected with this cell without a clip per stripe.
      for (let d = Math.ceil((left + top) / 6) * 6; d < right + bottom; d += 6) {
        ctx.moveTo(Math.max(left, d - bottom), Math.min(bottom, d - left));
        ctx.lineTo(Math.min(right, d - top), Math.max(top, d - right));
      }
      ctx.stroke();
      continue;
    }
    const fade = ctx.createLinearGradient(0, a, 0, b);
    fade.addColorStop(0, zone.color);
    fade.addColorStop(1, zone.color + "44");
    ctx.fillStyle = fade;
    ctx.globalAlpha = alpha;
    ctx.fillRect(x, y, width, height);
  }
  ctx.restore();
  return hovered;
}

export function paintProfile(
  ctx: CanvasRenderingContext2D,
  profile: NonNullable<Panel["profile"]>,
  width: number,
  height: number,
  sy: (p: number) => number,
) {
  const visible = profile.filter(([price]) => sy(price) >= 0 && sy(price) < height);
  const max = Math.max(0.000001, ...visible.map(([, v]) => Math.abs(v)));
  const x = PADL + width / 2;
  ctx.fillStyle = C.grid;
  ctx.fillRect(x, 0, 1, height);
  for (const [price, value] of visible) {
    ctx.fillStyle = value >= 0 ? C.up : C.down;
    ctx.fillRect(x, sy(price), (value / max) * (width / 2 - 2), 2);
  }
}

// Derived only on data/settings changes. Panning reuses the same series.
export function makeStudy(
  mode: Indicator,
  cumulative: boolean,
  series: DeltaSeries | null,
  panel: Panel | undefined,
  interval: Interval | null,
) {
  if (mode === "imbalance" || mode === "one" || mode === "eight") {
    const step = interval ? MINUTES[interval] * MINUTE : 0;
    const bars = panel?.bars ?? [];
    const times = bars.map((b) => b.t + step / 2);
    if (mode === "imbalance") {
      return {
        kind: "heat" as const,
        times,
        step,
        cells: bars.map((b) =>
          BANDS.map((_, k) => ({
            value: imbalance(b, k),
            complete: !!(b.mask & (1 << k)) && !!(b.mask & (1 << (7 + k))),
          })),
        ),
      };
    }
    const last = mode === "one" ? 3 : 6;
    return {
      kind: "depth" as const,
      times,
      step,
      curves: ([0, 1] as const).map((side) => bars.map((b) => notional(b, side, last))),
    };
  }
  const h = histogram(mode === "cvd" ? "delta" : mode, mode !== "cvd" && cumulative, series, panel, interval);
  return {
    kind: "flow" as const,
    times: h?.times ?? [],
    step: h?.step ?? 1,
    values: h?.values ?? [],
    signed: mode !== "volume" && mode !== "trades",
    cvd: mode === "cvd" ? series?.cvd : undefined,
  };
}

export function paintStudy(
  ctx: CanvasRenderingContext2D,
  study: ReturnType<typeof makeStudy>,
  theme: Theme,
  w: number,
  h: number,
  t0: number,
  t1: number,
  cursorX: number | undefined,
  empty: string,
) {
  const left = PADL + profileWidth(w),
    right = w - PADR;
  const span = t1 - t0 || 1;
  const x = (t: number) => left + ((t - t0) / span) * (right - left);
  const dx = ((right - left) * study.step) / span;
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, w, h);
  if (right <= left || h < 20) return;
  const indices: number[] = [];
  let focus = -1;
  const cursor = cursorX != null && cursorX >= left && cursorX <= right ? cursorX : undefined;
  study.times.forEach((time, i) => {
    const px = x(time);
    if (px + dx / 2 < left || px - dx / 2 > right) return;
    indices.push(i);
    if (cursor === undefined || Math.abs(px - cursor) <= dx / 2) focus = i;
  });
  const label = (text: string, y: number, color: string) => {
    ctx.font = "11px ui-monospace, monospace";
    ctx.textAlign = "right";
    ctx.fillStyle = color;
    ctx.fillText(text, w - 4, y, PADR - 7);
  };
  ctx.save();
  ctx.beginPath();
  ctx.rect(left, 0, right - left, h);
  ctx.clip();
  let present = false;
  const labels: [string, number, string][] = [];
  if (study.kind === "flow") {
    const values = indices.map((i) => study.values[i]).filter((v): v is number => v != null);
    present = values.length > 0;
    const peak = Math.max(1e-10, ...values.map(Math.abs));
    const base = study.signed ? h / 2 : h - 3;
    ctx.fillStyle = C.grid;
    ctx.fillRect(left, base, right - left, 1);
    ctx.globalAlpha = study.cvd ? 0.55 : 0.84;
    for (const i of indices) {
      const v = study.values[i];
      if (!v) continue;
      ctx.fillStyle = v > 0 ? C.up : C.down;
      ctx.fillRect(x(study.times[i]) - dx * 0.38, base, Math.max(1, dx * 0.76), (-v / peak) * (base - 4));
    }
    ctx.globalAlpha = 1;
    const v = study.values[focus];
    if (v != null) labels.push([short(v), h / 2 + 4, v < 0 ? C.down : C.up]);
    if (study.cvd && present) {
      const cvd = study.cvd;
      const seen = indices.map((i) => cvd[i]);
      const low = Math.min(...seen),
        range = Math.max(...seen) - low;
      const color = theme === "light" ? "#3d55ca" : "#96afff";
      ctx.beginPath();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      for (const i of indices)
        ctx.lineTo(x(study.times[i]), range ? h - 4 - ((cvd[i] - low) / range) * (h - 8) : h / 2);
      ctx.stroke();
      if (cvd[focus] != null) labels.push([short(cvd[focus]), 14, color]);
    }
  } else if (study.kind === "heat") {
    const row = (h - 6) / BANDS.length;
    for (const i of indices)
      study.cells[i].forEach(({ value, complete }, k) => {
        if (value == null) return;
        present = true;
        ctx.globalAlpha = (0.12 + 0.88 * Math.min(1, Math.abs(value) / 50)) * (complete ? 1 : 0.45);
        ctx.fillStyle =
          value >= 0
            ? theme === "light"
              ? "#1265b8"
              : "#4495f1"
            : theme === "light"
              ? "#c95a10"
              : "#ff913d";
        ctx.fillRect(x(study.times[i]) - dx / 2, h - 3 - (k + 1) * row, dx + 0.2, row);
      });
    ctx.globalAlpha = 1;
    if (present) labels.push(["8%", 14, C.axisText], ["0.1%", h - 5, C.axisText]);
  } else {
    const values = study.curves
      .flatMap((line) => indices.map((i) => line[i].value))
      .filter((v): v is number => v != null);
    present = values.length > 0;
    const lo = Math.min(...values),
      spanY = Math.max(...values) - lo;
    study.curves.forEach((line, side) => {
      const color = side === 0 ? C.up : C.down;
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = 1.7;
      let pen = false;
      for (const i of indices) {
        const { value, partial } = line[i];
        if (value === null) {
          pen = false;
          continue;
        }
        const px = x(study.times[i]),
          py = spanY ? h - 6 - ((value - lo) / spanY) * (h - 12) : h / 2;
        ctx.globalAlpha = partial ? 0.55 : 1;
        if (pen) {
          ctx.lineTo(px, py);
          ctx.stroke();
        } else ctx.fillRect(px - 1, py - 1, 2, 2);
        ctx.beginPath();
        ctx.moveTo(px, py);
        pen = true;
      }
      const p = line[focus];
      if (p?.value != null) labels.push([(p.partial ? "≈" : "") + short(p.value), side ? h - 10 : 18, color]);
    });
  }
  if (cursor != null) {
    ctx.globalAlpha = 1;
    ctx.fillStyle = C.crosshair;
    ctx.fillRect(cursor, 0, 1, h);
  }
  ctx.restore();
  if (!present) {
    ctx.font = "12px system-ui";
    ctx.fillStyle = C.axisText;
    ctx.fillText(empty, left + 3, h / 2 + 4, Math.max(1, w - left - 12));
  }
  for (const [text, py, color] of labels) label(text, py, color);
  return focus;
}
