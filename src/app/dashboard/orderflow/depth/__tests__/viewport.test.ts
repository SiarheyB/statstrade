import { it, expect } from "vitest";
import {
  initial,
  translateTime,
  scaleTime,
  atTick,
  sliceWindow,
  scalePrice,
  translatePrice,
} from "../viewport";
import { geometry, chartModel, defaults } from "../renderDepth";
import { calculatePanel } from "@/lib/depth";

it("keeps the time under the pointer fixed and handles fractional candles and margins", () => {
  const view = scaleTime(initial, 0.5, 0.8);
  expect(view.start + 0.8 * view.span).toBeCloseTo(96);
  const shifted = translateTime(view, -0.75);
  const { from, to, shift, span } = sliceWindow(shifted);
  expect(from).toBe(47);
  expect(to).toBe(108);
  const g = geometry(900, 700, to - from, true, { shift, span });
  expect(g.index(g.x(9))).toBe(9);
  expect(g.x(9)).toBeCloseTo(g.left + (9.5 - 0.25) * g.dx);
  const margin = sliceWindow(translateTime(initial, 20));
  const other = geometry(900, 700, margin.to - margin.from, true, margin);
  expect(other.index(other.right - 4)).toBeNull();
  expect(other.index(other.left + 2)).toBe(0);
});
it("prevents losing all data during extreme pan and zoom", () => {
  for (const factor of [0, 0.001, 1, 1e6])
    for (const dir of [-1, 1]) {
      const view = translateTime(scaleTime(initial, factor, 0.7), dir * 1e8);
      const { from, to, span } = sliceWindow(view);
      expect(span).toBeGreaterThanOrEqual(5);
      expect(to - from).toBeGreaterThanOrEqual(span * 0.4);
      expect(from).toBeGreaterThanOrEqual(0);
      expect(to).toBeLessThanOrEqual(120);
    }
});
it("keeps history stationary across rollovers, but follows the right edge in live mode", () => {
  const live = scaleTime(initial, 0.25, 1);
  expect(atTick(live, 3)).toEqual(live);
  const history = translateTime(live, -11);
  expect(atTick(history, 3).start).toBe(history.start - 3);
});
it("keeps prices under the zoom anchor, pans independently and round trips", () => {
  const range = { min: 100, max: 200 };
  const zoom = scalePrice(range, 0.5, 180);
  expect(zoom).toEqual({ min: 140, max: 190 });
  const manual = translatePrice(zoom, 10);
  const bars = calculatePanel([], "binance-spot", "1m", 1800000000000);
  const m = chartModel({ bars, exchange: "binance-spot" }, defaults, 850, 720, undefined, manual);
  expect(m.min).toBe(150);
  expect(m.max).toBe(200);
  expect(m.priceAt(m.y(182))).toBeCloseTo(182);
  expect(scalePrice(range, 0, 165).max).toBeGreaterThan(scalePrice(range, 0, 165).min);
});
