import { afterEach, expect, it, vi } from "vitest";
import { createOrderBook } from "../orderbook.mjs";
import { createDepth } from "../depth.mjs";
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

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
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

const snap = (lastUpdateId, mid) => ({
  lastUpdateId,
  bids: [[String(mid - 0.1), "1"], [String(mid - 3), "2"]],
  asks: [[String(mid + 0.1), "1"], [String(mid + 3), "2"]],
});
const response = (data) => ({ ok: true, json: async () => data });
async function setup(market = "futures", symbol = "BTCUSDT") {
  vi.useFakeTimers();
  vi.setSystemTime(1_800_000_000_000);
  const handlers = {};
  const request = vi.fn().mockResolvedValueOnce(response(snap(100, 1000)));
  vi.stubGlobal("fetch", request);
  vi.stubGlobal("WebSocket", class {
    addEventListener(key, fn) { handlers[key] = fn; }
    close() {}
  });
  const book = createOrderBook({ symbol, market });
  let u = 100;
  const diff = (b = [], a = [], pu = u) => {
    handlers.message({ data: JSON.stringify({ e: "depthUpdate", U: u + 1, u: ++u, pu, b, a }) });
  };
  book.connect();
  handlers.open();
  await vi.advanceTimersByTimeAsync(0);
  diff();
  const depth = createDepth({ query: vi.fn() }, 2000);
  const sample = (mid) => depth.start({ symbol, exchange: "binance-" + market, book }, Date.now(), mid - 0.1, mid + 0.1)?.finish();
  return { book, sample, diff, request, handlers };
}

it("replenishes near the bid edge without a feed gap, replaying updates including deletes during REST", async () => {
  const { book, request, diff, sample } = await setup();
  const epoch = book.epoch;
  await vi.advanceTimersByTimeAsync(60_000);
  diff();
  sample(1000);
  sample(999.6);
  expect(request).toHaveBeenCalledTimes(1);
  const pending = Promise.withResolvers();
  request.mockReturnValueOnce(pending.promise);
  diff([["999.9", "0"], ["997.9", "1"]], [["998.1", "1"]]);
  sample(998);
  expect(request).toHaveBeenCalledTimes(2);
  expect(book.synced).toBe(true);
  expect(book.bidFloor).toBe(997);
  diff([["995", "0"], ["996", "5"]]);
  sample(998);
  expect(request).toHaveBeenCalledTimes(2);
  pending.resolve(response(snap(103, 998)));
  await vi.advanceTimersByTimeAsync(0);
  expect(book.bidFloor).toBe(995);
  expect(book.askCeiling).toBe(1003);
  expect(book.bids.has("995")).toBe(false);
  expect(book.bids.get("996")).toBe(5);
  expect(book.asks.get("1003")).toBe(2);
  expect(book.epoch).toBe(epoch);
  expect(book.stats.resyncCount).toBe(1);
  diff();
  expect(book.synced).toBe(true);
});

it.each([["spot", 300_000], ["futures", 60_000]])("limits %s requests and waits for the stream to catch up", async (market, gap) => {
  const { book, request, diff, sample } = await setup(market, "ETHUSDT");
  request.mockResolvedValueOnce(response(snap(105, 1004)));
  sample(1004);
  expect(request).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(gap);
  diff();
  sample(1004);
  await vi.advanceTimersByTimeAsync(0);
  expect(request).toHaveBeenCalledTimes(2);
  expect(book.askCeiling).toBe(1003);
  diff(); diff(); diff();
  expect(book.askCeiling).toBe(1007);
  expect(book.bidFloor).toBe(997);
  for (let i = 0; i < 10; i++) sample(1009);
  expect(request).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(gap);
  diff();
  sample(1004);
  expect(request).toHaveBeenCalledTimes(2);
});

it("respects rate limits without discarding the active book or accepting stale responses", async () => {
  const { book, request, diff, sample } = await setup();
  request.mockResolvedValueOnce(new Response("", { status: 429, headers: { "Retry-After": "180" } }))
    .mockResolvedValueOnce(response(snap(101, 1008)));
  for (let i = 0; i < 4; i++) {
    await vi.advanceTimersByTimeAsync(60_000);
    diff();
    sample(1008);
    await vi.advanceTimersByTimeAsync(0);
    expect(request).toHaveBeenCalledTimes(i < 3 ? 2 : 3);
    expect(book.askCeiling).toBe(1003);
    expect(book.synced).toBe(true);
  }
});

it("cancels the optional snapshot on a sequence gap and rejects its late response", async () => {
  const { book, request, diff, sample } = await setup();
  await vi.advanceTimersByTimeAsync(60_000);
  const pending = Promise.withResolvers();
  request.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(response(snap(104, 1001)));
  diff();
  sample(998);
  diff([], [], 88);
  await vi.advanceTimersByTimeAsync(0);
  expect(request).toHaveBeenCalledTimes(3);
  expect(request.mock.calls[1][1].signal.aborted).toBe(true);
  pending.resolve(response(snap(104, 995)));
  await vi.advanceTimersByTimeAsync(0);
  expect(book.bidFloor).toBe(998);
  expect(book.stats.resyncCount).toBe(2);
});

it("does not fetch again on a reversal inside the already covered range", async () => {
  const { book, request, diff, sample } = await setup();
  await vi.advanceTimersByTimeAsync(60_000);
  diff();
  request.mockResolvedValueOnce(response(snap(102, 996)));
  sample(996);
  await vi.advanceTimersByTimeAsync(60_000);
  diff();
  expect(book.bidFloor).toBe(993);
  sample(1000);
  expect(request).toHaveBeenCalledTimes(2);
});

it("rejects malformed levels before changing either side of the book", async () => {
  const { book, request, diff, sample } = await setup();
  const invalid = snap(102, 996);
  invalid.asks.splice(1, 0, ["998", "invalid"]);
  request.mockResolvedValueOnce(response(invalid));
  await vi.advanceTimersByTimeAsync(60_000);
  diff();
  sample(996);
  await vi.advanceTimersByTimeAsync(0);
  expect(book.bidFloor).toBe(997);
  expect(book.bestBid().price).toBe(999.9);
  expect(book.bestAsk().price).toBe(1000.1);
});

it("times out without a reconnect and cancels outstanding work on close", async () => {
  const { book, request, diff, sample } = await setup();
  request.mockImplementation(() => new Promise(() => {}));
  await vi.advanceTimersByTimeAsync(60_000);
  diff();
  sample(996);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(request.mock.calls[1][1].signal.aborted).toBe(true);
  expect(book.synced).toBe(true);
  await vi.advanceTimersByTimeAsync(60_000);
  diff();
  sample(996);
  book.close();
  expect(request.mock.calls[2][1].signal.aborted).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});

it.each(["spot","futures"])("restores a checkpoint only if the next %s event proves continuity", async (market) => {
  const {book,diff,request,handlers} = await setup(market);
  diff([["999.9","7"]]);
  const checkpoint = book.checkpoint();
  const restored = createOrderBook({symbol:"BTCUSDT",market});
  const callbacks = {};
  vi.stubGlobal("WebSocket",class {
    addEventListener(k,f){callbacks[k]=f}
    close(){}
  });
  restored.connect(checkpoint);
  callbacks.open();
  expect(restored.synced).toBe(false);
  callbacks.message({data:JSON.stringify({e:"depthUpdate",U:103,u:103,pu:102,a:[["1000.1","4"]]})});
  expect(restored.synced).toBe(true);
  expect(restored.bestBid().qty).toBe(7);
  expect(restored.bestAsk().qty).toBe(4);
  expect(request).toHaveBeenCalledTimes(1);
  expect(restored.bidFloor).toBe(997);
  request.mockResolvedValueOnce(response(snap(112,1002)));
  handlers.close();
  restored.close();
  const broken = createOrderBook({symbol:"BTCUSDT",market});
  broken.connect(checkpoint);
  callbacks.open();
  callbacks.message({data:JSON.stringify({e:"depthUpdate",U:110,u:111,pu:109})});
  await vi.advanceTimersByTimeAsync(0);
  expect(request).toHaveBeenCalledTimes(2);
  expect(broken.bidFloor).toBe(999);
  expect(broken.bestBid().qty).toBe(1);
  expect(broken.updatedAt).toBe(0);
  broken.close();
});

it.each(["stale", "foreign", "corrupt", "timeout"])("refreshes a %s checkpoint without publishing stale depth", async reason => {
  const {book,request,handlers} = await setup();
  const data = book.checkpoint();
  book.close();
  if (reason === "stale") await vi.advanceTimersByTimeAsync(31_000);
  const next = createOrderBook({symbol:reason === "foreign" ? "ETHUSDT" : "BTCUSDT"});
  request.mockResolvedValueOnce(response(snap(301, 1010)));
  next.connect(reason === "corrupt" ? data.subarray(0,4) : data);
  handlers.open();
  expect(next.synced).toBe(false);
  if (reason === "timeout") expect(request).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(reason === "timeout" ? 3001 : 0);
  expect(request).toHaveBeenCalledTimes(2);
  expect(next.bidFloor).toBe(1007);
  expect(next.updatedAt).toBe(0);
  next.close();
});
