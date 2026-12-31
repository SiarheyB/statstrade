import { expect, it } from "vitest";
import {
  bookThreshold,
  minuteRetentionDays,
  packLevels,
  encodeFrames,
  decodeFrames,
  storeBook,
} from "../bookBlocks.mjs";

const time = Date.UTC(2026, 11, 31);
it("always applies the archive guard to the earliest configured book expiry", () => {
  expect(minuteRetentionDays(30, 0)).toBe(30);
  expect(minuteRetentionDays(30, 15)).toBe(15);
  expect(minuteRetentionDays(0, 60)).toBe(60);
  expect(minuteRetentionDays(0, 0)).toBe(0);
  expect(minuteRetentionDays(NaN, -1)).toBe(0);
});

it("only bypasses untouched seed thresholds for compact feeds", () => {
  const seed = { minCoins: 500, collectAll: false, compactDefault: true };
  expect(bookThreshold(seed, true, 500)).toBe("all");
  expect(bookThreshold(seed, false, 500)).toBe(500);
  expect(bookThreshold({ ...seed, compactDefault: false }, true, 500)).toBe(500);
  expect(bookThreshold({ minCoins: 25 }, true, 500)).toBe(25);
  expect(bookThreshold({ collectAll: true }, false, 500)).toBe("all");
  expect(bookThreshold(undefined, true, 500)).toBe("all");
  expect(bookThreshold(undefined, false, 500)).toBe(500);
  expect(bookThreshold(undefined, false, undefined)).toBeNull();
});

const frames = [
  {
    t: time,
    levels: [
      [50000, 0.00000001, 0],
      [50025, 1, 2],
    ],
  },
  {
    t: time + 2005,
    levels: [
      [50025, 1, 2],
      [50050, 0, 3.23213211],
    ],
  },
  {
    t: time + 3999,
    levels: [
      [50025, 1, 2],
      [50050, 0, 3.23213211],
    ],
  },
  { t: time + 6000, levels: [] },
  { t: time + 8000, levels: [[50000, 1 / 3, 0]] },
];

it("round-trips deletions, unchanged snapshots, timestamps and both sides without rounding", () => {
  const block = encodeFrames(frames);
  expect(decodeFrames(block)).toEqual(frames);
  expect(() => decodeFrames(block.subarray(0, -3))).toThrow();
  expect(() => decodeFrames(Buffer.from("garbage"))).toThrow();
});

it("stores only changed levels between repeated snapshots", () => {
  const levels = Array.from({ length: 300 }, (_, i) => [i + 1, 0, 0.01 * i + 1]);
  const input = Array.from({ length: 30 }, (_, i) => ({ t: time + i * 2000, levels }));
  const block = encodeFrames(input);
  expect(block.length).toBeLessThan((30 * 300 * 24) / 10);
  expect(decodeFrames(block)).toEqual(input);
});

it("packs sparse integer ticks with signed amounts including levels traded on both sides", () => {
  const levels = new Map([
    [25, { bid: 3, ask: 1 }],
    [75, { bid: 0, ask: 4 }],
  ]);
  expect(packLevels(levels, 25)).toEqual({ ticks: [1, 1, 3], amounts: [3, -1, -4] });
  expect(packLevels(levels, 10)).toBeNull();
});

it("uses the raw block as the idempotency key before adding rollup counters", async () => {
  const calls = [];
  const client = {
    query: async (sql) => {
      calls.push(sql);
      return { rowCount: 0 };
    },
  };
  await storeBook(
    client,
    {
      symbol: "BTCUSDT",
      exchange: "binance-spot",
      bucketMs: time,
      frames,
      snaps: 5,
      midSum: 123,
      prices: new Map([[25, { bid: 1, ask: 0 }]]),
    },
    25,
  );
  expect(calls).toHaveLength(1);
  expect(calls[0]).toContain("ObBookChunk");
});
