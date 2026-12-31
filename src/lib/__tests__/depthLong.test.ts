import { expect, it } from "vitest";
import { align, calculatePanel, INTERVALS, MINUTES, MINUTE, type Reading } from "../depth";
import { orderflowWindow } from "../orderflow";

const monday = Date.UTC(2026, 11, 28);
it("aligns even Sunday night with the Monday UTC weekly candle", () => {
  expect(align(monday + 7 * 86400000 - 1, 604800000)).toBe(monday);
  expect(align(monday, 604800000)).toBe(monday);
});
it("offers depth and limit history on every map timeframe", () => {
  expect(INTERVALS).toEqual(["1m", "5m", "15m", "1h", "4h", "12h", "1d", "1w"]);
  for (const tf of INTERVALS) expect(orderflowWindow(tf)?.tf).toBe(MINUTES[tf] * MINUTE);
});
it.each(["4h", "12h", "1d", "1w"] as const)(
  "uses independent complete observations on %s and excludes the forming candle",
  (interval) => {
    const n = MINUTES[interval];
    const rows: Reading[] = Array.from({ length: 31 }, (_, i) => ({
      t: new Date(monday + (i - 30) * n * MINUTE),
      exchange: "binance-spot",
      samples: n,
      epoch: 1,
      o: 100,
      h: 102,
      l: 99,
      c: 101,
      buy: null,
      sell: null,
      trades: null,
      levels: Array(14).fill(i === 30 ? 103 : 99 + (i % 2) * 2),
      mask: 1,
    }));
    const last = (elapsed: number) =>
      calculatePanel(rows, "binance-spot", interval, monday + (elapsed - 1) * MINUTE).at(-1)!;
    expect(last(n - 1).z).toBeNull();
    expect(last(n).z?.[0]).toBe(3);
    expect(last(n).z?.[1]).toBeNull();
    expect(last(n).t).toBe(monday);
  },
);

import { mapZones, mapPrefs } from "@/app/dashboard/orderflow/mapModel";
it("can score only the verified inner section, without stretching it across missing depth", () => {
  const rows: Reading[] = Array.from({ length: 31 }, (_, i) => ({
    t: new Date(monday + (i - 30) * MINUTE),
    exchange: "binance-futures",
    samples: 1,
    epoch: 1,
    o: 100,
    h: 102,
    l: 99,
    c: 100,
    buy: null,
    sell: null,
    trades: null,
    levels: Array(14).fill(200),
    mask: 0,
    innerLevels: [-1, -1, i === 30 ? 103 : 99 + (i % 2) * 2, ...Array(11).fill(-1)],
  }));
  function render() {
    const bars = calculatePanel(rows, "binance-futures", "1m", monday);
    return mapZones(
      { exchange: "binance-futures", bars: bars.slice(-1) },
      "1m",
      { ...mapPrefs().depth, visible: true, threshold: 1 },
      "light",
    );
  }
  expect(render()).toMatchObject([{ inner: 99.75, outer: 99.63, volume: 103, band: 2, z: 3 }]);
  for (const r of rows.slice(0, 7)) r.innerLevels = undefined;
  expect(render()).toEqual([]);
});
