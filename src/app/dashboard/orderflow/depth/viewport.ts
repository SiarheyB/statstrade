import { WINDOW } from "@/lib/depth";

export type TimeView = { start: number; span: number };
export type PriceRange = { min: number; max: number };
export const initial: TimeView = { start: 0, span: WINDOW };
export const minSpan = 5;
// Compression adds room on the time axis without inventing candles or loading extra history.
export const maxSpan = WINDOW * 2;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

// Units are fractional bars. Leave space to move the chart even when all bars fit.
export function translateTime(view: TimeView, delta: number): TimeView {
  const { span, start } = view;
  return { span, start: clamp(start + delta, -span * 0.6, WINDOW - span * 0.4) };
}
export function scaleTime(view: TimeView, factor: number, anchor: number): TimeView {
  const span = clamp(view.span * factor, minSpan, maxSpan);
  return translateTime({ ...view, span }, (view.span - span) * anchor);
}
export function atTick(view: TimeView, elapsedBars: number) {
  return elapsedBars && view.start + view.span < WINDOW - 1e-6 ? translateTime(view, -elapsedBars) : view;
}
export function sliceWindow({ start, span }: TimeView) {
  const from = Math.max(0, Math.floor(start));
  return { from, to: Math.min(WINDOW, Math.ceil(start + span)), shift: from - start, span };
}
export function translatePrice({ min, max }: PriceRange, delta: number): PriceRange {
  return { min: min + delta, max: max + delta };
}
export function scalePrice({ min, max }: PriceRange, factor: number, anchor: number): PriceRange {
  const span = max - min;
  const k = clamp(span * factor, 0.1, 1e7) / span;
  return { min: anchor + (min - anchor) * k, max: anchor + (max - anchor) * k };
}
