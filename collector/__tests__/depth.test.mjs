import { describe, expect, it, vi } from "vitest";
import { createDepth } from "../depth.mjs";

const minute = 1_800_000_000_000;
const feed = (symbol = "BTCUSDT", exchange = "binance-spot") => ({
  symbol,
  exchange,
  book: { synced: true, updatedAt: minute, epoch: 11, bidFloor: 92, askCeiling: 100.6 },
});
function sample(depth, f, i, bid = 99.95, ask = 100.05) {
  const t = minute + i * 2000;
  f.book.updatedAt = t;
  const point = depth.start(f, t, bid, ask);
  if (!point) return;
  point.bid(99.9, 2);
  point.bid(99.75, 4);
  point.ask(100.5, 3);
  point.ask(105, 10);
  point.ask(109, 20);
  point.finish();
}
describe("unfiltered depth minutes", () => {
  it("prunes only the four supported streams using their primary key prefix", async () => {
    const pool = { query: vi.fn() };
    await createDepth(pool, 2000).prune();
    const [sql, args] = pool.query.mock.calls[0];
    expect(sql).toContain('DELETE FROM "ObDepthMinute"');
    expect(sql).toContain("10 days");
    expect(args).toEqual([
      ["BTCUSDT", "ETHUSDT"],
      ["binance-futures", "binance-spot"],
    ]);
  });
  it("measures disjoint USDT bands, preserves zeros, distinguishes unknown levels, batches four markets", async () => {
    const pool = { query: vi.fn() };
    const depth = createDepth(pool, 2000);
    for (const exchange of ["binance-spot", "binance-futures", "bybit-spot"])
      for (const symbol of ["BTCUSDT", "ETHUSDT", "SOLUSDT"])
        for (let i = 0; i < 30; i++) sample(depth, feed(symbol, exchange), i);
    await depth.flush(minute);
    expect(pool.query).not.toHaveBeenCalled();
    await depth.flush(minute + 60000);
    expect(pool.query).toHaveBeenCalledTimes(1);
    const [sql, args] = pool.query.mock.calls[0];
    expect(sql).toContain("ON CONFLICT");
    expect(args).toHaveLength(56);
    expect(args.slice(0, 3)).toEqual(["BTCUSDT", "binance-spot", new Date(minute)]);
    expect(args[3].slice(0,14).map((x) => +x.toFixed(2))).toEqual([
      199.8, 399, 0, 0, 0, 0, 0, 0, 0, 301.5, -1, -1, 1050, -1,
    ]);
    expect(args.slice(4, 10)).toEqual([1023, 11, 100, 100, 100, 100]);
  });
  it("adds signed print counts to the same minute and only to the same venue", async () => {
    const pool = { query: vi.fn() };
    const depth = createDepth(pool, 2000);
    for (let i = 0; i < 30; i++) {
      sample(depth, feed(), i);
      depth.trades(feed(), minute + i * 2000, 3, -1);
      depth.trades(feed("BTCUSDT", "binance-futures"), minute + i * 2000, 8, 2);
    }
    await depth.flush(minute + 60000);
    expect(pool.query.mock.calls[0][1].slice(10, 12)).toEqual([90, -30]);
  });
  it("reports the conservative minimum coverage in basis points and never upgrades prior partial samples", async () => {
    const pool = { query: vi.fn() };
    const depth = createDepth(pool, 2000);
    const f = feed();
    f.book.bidFloor = 99.731;
    f.book.askCeiling = 100.098;
    sample(depth, f, 0);
    f.book.bidFloor = 98;
    f.book.askCeiling = 101;
    for (let i = 1; i < 30; i++) sample(depth, f, i);
    await depth.flush(minute + 60000);
    const [sql, args] = pool.query.mock.calls[0];
    expect(sql).toContain('"bidDepthBps"');
    expect(args.slice(12)).toEqual([26, 9]);
    expect(args[3].slice(14)).toEqual([0,0,-1,-1,-1,-1,-1,0,-1,-1,-1,-1,-1,-1]);
    expect(args[4]).toBe(3);
  });
  it("ignores stale, crossed, unsynced, sparse and resynchronising books", async () => {
    const pool = { query: vi.fn() };
    const depth = createDepth(pool, 2000);
    const f = feed();
    expect(depth.start(f, minute + 20000, 99, 101)).toBeFalsy();
    expect(depth.start(f, minute, 101, 100)).toBeFalsy();
    f.book.synced = false;
    expect(depth.start(f, minute, 99, 101)).toBeFalsy();
    for (let i = 0; i < 30; i++) {
      const current = feed();
      current.book.epoch = i < 15 ? 11 : 12;
      sample(depth, current, i);
      if (i < 14) sample(depth, feed("ETHUSDT"), i);
    }
    await depth.flush(minute + 60000);
    expect(pool.query).not.toHaveBeenCalled();
  });
  it("retries a closed batch without double counting samples", async () => {
    const pool = { query: vi.fn().mockRejectedValueOnce(Error("offline")).mockResolvedValue(null) };
    const depth = createDepth(pool, 2000);
    for (let i = 0; i < 30; i++) sample(depth, feed(), i);
    for (let i = 0; i < 3; i++) await depth.flush(minute + 60000);
    expect(pool.query).toHaveBeenCalledTimes(2);
    expect(pool.query.mock.calls[1]).toEqual(pool.query.mock.calls[0]);
  });
  it("keeps saving the original minute during rolling upgrades before the new columns exist", async () => {
    const pool = { query: vi.fn().mockRejectedValueOnce({ code: "42703" }).mockResolvedValue(null) };
    const depth = createDepth(pool, 2000);
    for (let i = 0; i < 30; i++) sample(depth, feed(), i);
    await depth.flush(minute + 60000);
    expect(pool.query).toHaveBeenCalledTimes(2);
    expect(pool.query.mock.calls[1][0]).not.toContain("bidDepthBps");
    expect(pool.query.mock.calls[1][1]).toHaveLength(12);
  });
});
