import { describe, expect, it } from "vitest";
import { formatRuler, measure, pointAt, priceDigits, type RulerPlot } from "../chartRuler";

const step = 300_000;
const plot: RulerPlot = {
  bars: Array.from({ length: 40 }, (_, i) => ({ t: i * step })),
  width: 400, height: 300, left: 0, right: 400, top: 0, bottom: 300,
  min: 40, max: 43, x: i => 5 + i * 10, step,
};
const from = { t: step, price: 41.25 };
const to = { t: 27 * step, price: 41.84 };

describe("price and time ruler", () => {
  it("reproduces the 26-bar example using tick-rounded prices and bar centres", () => {
    const a = pointAt(plot, 13, 175.2, 2);
    const b = pointAt(plot, 279, 116.1, 2);
    expect(a).toEqual(from);
    expect(b).toEqual(to);
    const result = measure(plot, a, b, 2);
    expect(result).toMatchObject({ x0: 15, y0: 175, x1: 275, ticks: 59, bars: 26 });
    expect(formatRuler(result, "ru")).toEqual(["0,59 (1,43%) 59", "Бары: 26, 2ч 10м"]);
  });

  it("keeps direction independent on the two axes and handles zero prices", () => {
    const down = measure(plot, to, from, 2);
    expect(formatRuler(down, "en")).toEqual(["-0.59 (-1.41%) -59", "Bars: -26, -2h 10m"]);
    expect(formatRuler(measure(plot, from, from, 2), "ru")).toEqual(["0,00 (0,00%) 0", "Бары: 0, 0м"]);
    expect(formatRuler(measure(plot, { ...from, price: 0 }, to, 2), "en")[0]).not.toMatch(/Infinity|NaN/);
    expect(measure(plot, { ...from, price: 42 }, to, 2)).toMatchObject({ ticks: -16, bars: 26 });
  });

  it("counts actual bars over a weekend, but reports elapsed calendar time", () => {
    const monday = 3 * 86400_000;
    const fx = { ...plot, bars: [{ t: 0 }, { t: monday }] };
    const result = measure(fx, pointAt(fx, 5, 120, 5), pointAt(fx, 15, 121, 5), 5);
    expect(formatRuler(result, "ru")[1]).toBe("Бары: 1, 3д");
    expect(result.ticks).toBe(-1000);
  });

  it("handles future space, clamps price and keeps time anchors when history arrives", () => {
    const short = { ...plot, bars: plot.bars.slice(0, 4) };
    expect(pointAt(short, 275, -10, 2)).toEqual({ t: to.t, price: 43 });
    expect(pointAt({ ...short, step: undefined }, 275, 320, 2)).toEqual({ t: 3 * step, price: 40 });
    const updated = { ...plot, bars: [{ t: -step }, ...plot.bars], x: (i: number) => i * 5 };
    expect(measure(updated, from, to, 2)).toMatchObject({ x0: 10, x1: 140, bars: 26 });
  });

  it("uses the available quote precision including very small crypto prices", () => {
    expect(priceDigits([{ t: 0, c: 48242.1 }])).toBe(1);
    expect(priceDigits([{ t: 0, c: 48242, h: 48244.01 }])).toBe(2);
    expect(priceDigits([{ t: 0, c: 1.10005 }])).toBe(5);
    expect(priceDigits([{ t: 0, price: [0.00000012, 0.00000017] }])).toBe(8);
  });
});
