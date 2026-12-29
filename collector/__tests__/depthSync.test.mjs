import { afterEach, expect, it, vi } from "vitest";
import { createOrderBook } from "../orderbook.mjs";
import { createTradeFeed } from "../trades.mjs";

it("counts taker prints independently of trade sizes and resets on drain", () => {
  const handlers = {};
  vi.stubGlobal(
    "WebSocket",
    class {
      addEventListener(key, fn) {
        handlers[key] = fn;
      }
    },
  );
  const feed = createTradeFeed({ symbol: "BTCUSDT", exchange: "binance-spot" });
  feed.connect();
  for (const [m, q] of [
    [false, 1],
    [false, 1],
    [true, 10],
    [true, 0],
  ]) {
    handlers.message({ data: JSON.stringify({ e: "trade", p: "50000", m, q }) });
  }
  expect(feed.drain()).toMatchObject({ count: 3, tradeDelta: 1, buyVol: 2, sellVol: 10 });
  expect(feed.drain()).toMatchObject({ count: 0, tradeDelta: 0 });
});

afterEach(() => vi.unstubAllGlobals());
it.each([
  [97, 100, 95],
  [102, 104, 100],
])("futures starts even at a snapshot boundary %i", async (U, u, pu) => {
  const handlers = {};
  vi.stubGlobal(
    "WebSocket",
    class {
      addEventListener(key, fn) {
        handlers[key] = fn;
      }
    },
  );
  vi.stubGlobal("fetch", async () => ({
    ok: true,
    json: async () => ({
      lastUpdateId: 100,
      bids: [
        ["99", "1"],
        ["95", "1"],
      ],
      asks: [
        ["101", "1"],
        ["106", "1"],
      ],
    }),
  }));
  const book = createOrderBook({ symbol: "BTCUSDT" });
  book.connect();
  handlers.open();
  await vi.waitFor(() => expect(book.synced).toBe(true));
  expect(book.bidFloor).toBe(95);
  expect(book.askCeiling).toBe(106);
  expect(book.updatedAt).toBe(0);
  handlers.message({ data: JSON.stringify({ e: "depthUpdate", U, u, pu, b: [["99", "5"]] }) });
  expect(book.updatedAt).toBeGreaterThan(0);
  expect(book.bestBid().qty).toBe(5);
});
