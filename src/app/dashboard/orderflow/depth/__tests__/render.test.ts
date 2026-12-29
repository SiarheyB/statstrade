import { it, expect } from "vitest";
import { calculatePanel } from "@/lib/depth";
import { flowValues, zones, defaults, geometry, timeLabels, chartModel, paint, short } from "../renderDepth";
import { vi } from "vitest";
const b = calculatePanel([], "binance-spot", "1m", 1800000000000)[0];
it("keeps all four signed zones on the correct side and obeys threshold, color and visibility", () => {
  const bar = {
    ...b,
    price: [98, 102, 95, 100] as [number, number, number, number],
    z: [3, -3, 2, 0, 0, 0, 0, -4, 4, 0, 0, 0, 0, 0],
  };
  const result = zones(bar, defaults);
  expect(result.map((r) => r.color)).toEqual([
    defaults.colors[0],
    defaults.colors[1],
    defaults.colors[3],
    defaults.colors[2],
  ]);
  expect(result[0].outer).toBeCloseTo(99.9);
  expect(result[3].outer).toBeCloseTo(100.25);
  expect(zones(bar, { ...defaults, threshold: 4 })).toHaveLength(2);
  expect(zones(bar, { ...defaults, visible: false })).toEqual([]);
  expect(zones(bar, { ...defaults, bands: [false, false, true, true, true, true, true] })).toEqual([]);
});
it("resets cumulative values at gaps; no fabricated zero", () => {
  const bars = [
    { ...b, flow: [1, 3, 7] as [number, number, number] },
    b,
    { ...b, flow: [4, 3, 1] as [number, number, number] },
  ];
  expect(flowValues(bars, "delta", true)).toEqual([-2, null, 1]);
  expect(flowValues(bars, "volume", false)).toEqual([4, null, 7]);
  expect(flowValues(bars, "trades", true)).toEqual([7, null, 1]);
  expect(flowValues([{ ...bars[0], tradeDelta: -3 }, bars[2]], "tradeDelta", false)).toEqual([-3, null]);
});
it("maps pointer to matching time slot on panels of different widths", () => {
  for (const w of [320, 740, 1400]) {
    const g = geometry(w, 680, 120, true);
    for (const i of [0, 57, 119]) expect(g.index(g.x(i))).toBe(i);
    expect(g.index(0)).toBeNull();
    expect(g.index(w - 10)).toBeNull();
  }
});
it("avoids duplicated dates at high screen widths and uses the user's timezone", () => {
  const bars = Array.from({ length: 120 }, (_, i) => ({ ...b, t: Date.UTC(2026, 1, 1, i) }));
  expect(timeLabels(bars, geometry(950, 720, 120, true), "auto").length).toBeGreaterThan(0);
  const labels = timeLabels(bars, geometry(950, 720, 120, true), "UTC+3");
  expect(labels.some((t) => t.label.includes(":"))).toBe(true);
  expect(labels.some((t) => t.label.includes("."))).toBe(true);
  expect(labels.every((t, i) => !i || t.label !== labels[i - 1].label)).toBe(true);
});
it("keeps time grid lines tied to the same timestamps during horizontal drags", () => {
  const bars = Array.from({ length: 61 }, (_, i) => ({ ...b, t: Date.UTC(2026, 1, 1, i) }));
  const g = geometry(800, 720, 60, true);
  const stamps = (series: typeof bars) => timeLabels(series, g, "UTC").map(({ i }) => series[i].t);
  const before = stamps(bars.slice(0, 60));
  const after = stamps(bars.slice(1));
  expect(before.length).toBeGreaterThan(3);
  expect(after).toEqual(expect.arrayContaining(before.slice(1, -1)));
});
it("renders OHLC, profile, zones, heat and both depth curves without connecting gaps", () => {
  const fillRect = vi.fn(),
    stroke = vi.fn(),
    moveTo = vi.fn(),
    gradient = vi.fn();
  const ctx = {
    fillRect,
    fillText: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
    beginPath: vi.fn(),
    moveTo,
    lineTo: vi.fn(),
    stroke,
    createLinearGradient: () => ({ addColorStop: gradient }),
  } as unknown as CanvasRenderingContext2D;
  const bars = Array.from({ length: 30 }, (_, i) => ({
    ...b,
    t: b.t + i * 60000,
    price: [100, 103, 97, i % 2 ? 102 : 99] as [number, number, number, number],
    flow: [1, i % 3, 4] as [number, number, number],
    z: [i === 0 ? 4 : 0],
    mask: i % 2 ? 0 : 16383,
    levels: i === 1 ? null : Array.from({ length: 14 }, (_, j) => (j % 2 ? 30 : 10)),
  }));
  const panel = {
    exchange: "binance-spot" as const,
    bars,
    profile: [
      [100, 100],
      [102, -10],
    ] as [number, number][],
  };
  for (const w of [340, 780]) {
    const model = chartModel(panel, { ...defaults, mode: w < 400 ? "delta" : "volume" }, w, 720);
    paint(ctx, model, "UTC");
    expect(model.priceAt(model.y(101))).toBeCloseTo(101);
  }
  expect(fillRect.mock.calls.every((args) => args.every(Number.isFinite))).toBe(true);
  expect(stroke).toHaveBeenCalledTimes(8);
  expect(moveTo).toHaveBeenCalledTimes(16);
  expect(gradient).toHaveBeenCalledTimes(4);
  expect([null, 1200, 15400000, -1500000000].map(short)).toEqual(["—", "1.2K", "15.4M", "-1.5B"]);
});
