import { expect, it } from "vitest";
import {
  MINUTE,
  closedDepthMinute,
  calculatePanel,
  compactUpdate,
  mergeDepth,
  imbalance,
  notional,
  type Reading,
  type DepthFrame,
} from "../depth";

const end = 1800000000000;
const row = (i: number, x: number): Reading => ({
  exchange: "binance-spot",
  t: new Date(end + i * MINUTE),
  levels: [x, ...Array(6).fill(10), 200 - x, ...Array(6).fill(20)],
  mask: 16383,
  o: 99,
  h: 105,
  l: 94,
  c: 100,
  buy: 3,
  sell: 1,
  trades: 6,
  epoch: 11,
  samples: 1,
});
const history = Array.from({ length: 30 }, (_, i) => row(i - 30, 99 + 2 * (i % 2)));
const bar = (rows: Reading[]) => calculatePanel(rows, "binance-spot", "1m", end).at(-1)!;
it("keeps sparse observations out of confirmed scores, and never compares different book sessions", () => {
  const observed = (r:Reading) => ({...r, mask: 0, observedMask: 129});
  const past = history.map(observed);
  const now = observed(row(0,110));
  const scored = bar([...past,now]);
  expect(scored.observed).toEqual({0:10, 7:-10});
  expect(scored.mask).toBe(0);
  expect(scored.z?.every(z => z === null)).toBe(true);
  expect(bar([...past,{...now,epoch:12}]).observed).toBeUndefined();
  expect(bar([...history,now]).observed).toBeUndefined();
  expect(bar([...past.slice(7),now]).observed).toBeUndefined();
  expect(bar([...past.slice(6),now]).observed?.[0]).toBe(10);
  expect(bar([...past,observed(row(0,-1))]).observed?.[0]).toBeUndefined();
  expect(bar([...past,observed(row(0,0))]).observed?.[0]).toBeUndefined();
  expect(bar([...past,{...now,mask:1}]).observed?.[0]).toBeUndefined();
  expect(calculatePanel([...past,now], "binance-spot","5m",end).at(-1)?.observed).toBeUndefined();
});
it("scores each side and band strictly against its own past", () => {
  const b = bar([...history, row(0, 110), row(1, 10000), { ...row(0, 0), exchange: "binance-futures" }]);
  expect(b.z?.[0]).toBe(10);
  expect(b.z?.[7]).toBe(-10);
  expect(b.z?.[1]).toBeNull();
  expect(b.flow).toEqual([3, 1, 6]);
  expect(notional(b, 0, 3)).toEqual({ value: 140, partial: false });
  expect(imbalance(b, 0)).toBeCloseTo(10);
});
it("never scores gaps, flat series, partial depth, stale history or open intervals", () => {
  expect(bar([...history.slice(7), row(0, 110)]).z?.[0]).toBeNull();
  expect(bar([...history.slice(6), row(0, 110)]).z?.[0]).toBe(10);
  expect(bar([...history, { ...row(0, 110), mask: 16382 }]).z?.[0]).toBeNull();
  expect(bar([...history, { ...row(0, 110), samples: 0 }]).levels).toBeNull();
  const gap = bar(history);
  expect(gap.price).toBeNull();
  expect(gap.levels).toBeNull();
  expect(imbalance(gap, 2)).toBeNull();
  const unknown = bar([row(0, -1)]);
  expect(notional(unknown, 0, 3)).toEqual({ value: 30, partial: true });
  expect(imbalance(unknown, 0)).toBeNull();
  const hour = calculatePanel([...history, row(0, 110)], "binance-spot", "1h", end).at(-1)!;
  expect(hour.z).toBeNull();
  expect(hour.levels?.[0]).toBe(110);
});
it("merges incremental responses, drops expired bars and preserves a matching profile", () => {
  const frame = (minute: number): DepthFrame => ({
    symbol: "BTCUSDT",
    interval: "1m",
    minute,
    profileAt: end,
    panels: [
      {
        exchange: "binance-spot",
        coverage: [26, 32],
        bars: calculatePanel(history, "binance-spot", "1m", minute),
        profile: [[100, 2]],
      },
    ],
  });
  const a = frame(end),
    b = frame(end + MINUTE);
  const delta = compactUpdate(b, end);
  expect(delta.panels[0].bars.length).toBeLessThan(8);
  expect(delta.panels[0].profile).toBeUndefined();
  expect(mergeDepth(a, delta)).toEqual(b);
  const noCoverage = { ...delta, panels: delta.panels.map((p) => ({ ...p, coverage: undefined })) };
  expect(mergeDepth(a, noCoverage).panels[0].coverage).toBeUndefined();
  const restricted = { ...delta, tapeEnabled: false };
  expect(mergeDepth({ ...a, tapeEnabled: true }, restricted)).toEqual(restricted);
  expect(compactUpdate(b, end - 10 * MINUTE)).toEqual(b);
  expect(compactUpdate(b, end + 2 * MINUTE)).toEqual(b);
});
it("shows a live incomplete hour as partial, never publishes stale depth as current", () => {
  const active = { ...row(0, 100), samples: 5, latest: new Date(end + 39 * MINUTE) };
  const hour = calculatePanel([active], "binance-spot", "1h", end + 39 * MINUTE).at(-1)!;
  expect(hour.levels?.[0]).toBe(100);
  expect(hour.mask).toBe(0);
  expect(hour.z).toBeNull();
  const stopped = { ...active, samples: 39, latest: new Date(end + 38 * MINUTE) };
  expect(calculatePanel([stopped], "binance-spot", "1h", end + 39 * MINUTE).at(-1)?.levels).toBeNull();
  expect(calculatePanel([active], "binance-spot", "1h", end + 59 * MINUTE).at(-1)?.levels).toBeNull();
});

it("waits for the collector flush when the last closed minute crosses midnight", () => {
  const t = Date.UTC(2026, 11, 12, 23, 59);
  expect(closedDepthMinute(t + MINUTE + 9999)).toBe(t - MINUTE);
  expect(closedDepthMinute(t + MINUTE + 10000)).toBe(t);
  expect(closedDepthMinute(t + 2 * MINUTE)).toBe(t);
});
