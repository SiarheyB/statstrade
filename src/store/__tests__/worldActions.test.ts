import { beforeEach, afterEach, vi, it, expect } from "vitest";
import { useGameStore } from "../gameStore";
import { BOT_PACKAGES } from "@/engine/player/algoBots";
import * as api from "@/lib/game/worldClient";
const state = useGameStore.getState;
const initial = state();
const request = vi.fn();
const answer = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status });
const assetId = initial.game.activeAssets[0].id;
const balance = () => state().game.account.balance;
beforeEach(() => {
  const game = initial.game;
  useGameStore.setState({
    ...initial,
    persistNow: vi.fn(),
    game: {
      ...game,
      contractPoints: 20,
      account: { ...game.account, balance: 100000 },
      perks: { ...game.perks, unlocked: ["PK_ALGO_DESK"] },
    },
  });
  vi.stubGlobal("fetch", request.mockReset());
});
afterEach(() => {
  state().stopTicking();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  useGameStore.setState(initial, true);
});
it("does not debit failed requests or overdrafts and applies server settlement amounts", async () => {
  const s = state();
  expect(await s.offerLoan(100001, 10, 7)).toMatchObject({ ok: false });
  expect(request).not.toHaveBeenCalled();
  request.mockRejectedValueOnce(Error("offline"));
  expect(await s.offerLoan(1000, 10, 7)).toMatchObject({ ok: false });
  expect(balance()).toBe(100000);
  const respond = (data: unknown) =>
    request.mockResolvedValueOnce(answer(data));
  respond({ id: "l" });
  expect(await s.offerLoan(1000, 10, 7)).toEqual({ ok: true });
  expect(balance()).toBe(99000);
  respond({ refund: 1000 });
  await s.cancelLoanOffer("l");
  respond({ amount: 400 });
  await s.takeLoan("loan");
  expect(balance()).toBe(100400);
  respond({ paid: 415 });
  await s.repayLoan("loan", 420);
  expect(balance()).toBe(99985);
  respond({ cost: 1000 });
  await s.createFund("Team", "", 5);
  respond({ refund: 50 });
  await s.leaveFund();
  respond({});
  expect(await s.joinFund("team")).toEqual({ ok: true });
  respond({});
  await s.depositToFund(200);
  respond({ amount: 110 });
  await s.withdrawFromFund(110);
  respond({});
  expect(await s.payoutFund(100)).toEqual({ ok: true });
  expect(balance()).toBe(98945);
  expect(
    request.mock.calls
      .slice(1)
      .map(([, options]) => JSON.parse(options.body).action),
  ).toEqual([
    "offer",
    "cancel",
    "take",
    "repay",
    "create",
    "leave",
    "join",
    "deposit",
    "withdraw",
    "payout",
  ]);
});
it("reconciles seized and won items, wallet and notices after sync", async () => {
  const s = state();
  s.creditWallet(200);
  expect(state().game.wallet).toBe(s.game.wallet + 200);
  s.receiveItem("life_car");
  s.receiveItem("life_car");
  expect(state().game.lifestyle.ownedItemIds).toEqual([
    ...s.game.lifestyle.ownedItemIds,
    "life_car",
  ]);
  request.mockResolvedValueOnce(
    answer({
      claimed: 125,
      defaulted: 1,
      seizedItems: ["life_car"],
      wonItems: ["life_jet", "life_jet"],
    }),
  );
  expect(await s.syncWorld()).toEqual({ claimed: 125, defaulted: 1 });
  expect(balance()).toBe(100125);
  expect(state().game.lifestyle.ownedItemIds).toEqual([
    ...s.game.lifestyle.ownedItemIds,
    "life_jet",
  ]);
  const notices = state().notices;
  expect(notices.length).toBeGreaterThan(1);
  s.dismissNotice(notices[0].id);
  expect(state().notices).toHaveLength(notices.length - 1);
  s.dismissOfflineReport();
  expect(state().offlineReport).toBeNull();
  s.receiveItem("life_car");
  s.sellShopItem("life_car");
  expect(state().game.lifestyle.ownedItemIds).not.toContain("life_car");
});
it("shares pending quote downloads and ignores delayed ticks after stop", async () => {
  const quotes = {
    quotes: { [assetId]: { price: 45, dayChangePct: 5 } },
    news: [{ id: "one", ts: 100, headline: "Test" }],
    regime: { type: "bull" },
  };
  request.mockResolvedValueOnce(answer(quotes));
  await Promise.all([state().refreshQuotes(), state().refreshQuotes()]);
  expect(request).toHaveBeenCalledOnce();
  expect(state().game.prices[assetId]).toBe(45);
  request.mockResolvedValueOnce(
    answer({ ...quotes, quotes: { [assetId]: { price: 15 } } }),
  );
  const pending = state().refreshQuotes();
  state().stopTicking();
  await pending;
  expect(state().game.prices[assetId]).toBe(45);
  expect(request.mock.calls[1][0]).toContain("newsSince=101");
});
it("starts polling only once and keeps candles and symbols in sync", async () => {
  vi.useFakeTimers();
  const s = state();
  s.addBot(assetId);
  request.mockImplementation(async (url: string) => {
    if (url.includes("candles"))
      return answer({ candles: [{ t: 1, o: 2, h: 4, l: 1, c: 3, v: 4 }] });
    if (url.includes("listing"))
      return answer({ listings: [{ ticker: "TEAM", assetId, name: "Team" }] });
    return answer({}, 503);
  });
  s.startTicking();
  s.startTicking();
  await vi.advanceTimersByTimeAsync(10);
  expect(request).toHaveBeenCalledTimes(4);
  expect(state().game.activeAssets[0].symbol).toBe("TEAM");
  expect(state().game.candles[assetId][0].close).toBe(3);
  s.stopTicking();
  await vi.advanceTimersByTimeAsync(70000);
  expect(request).toHaveBeenCalledTimes(4);
});
it("respects bot slots, charges licenses once and tracks a published strategy", () => {
  const s = state();
  s.addBot(assetId);
  const [bot] = state().game.bots;
  const charged = balance();
  expect(charged).toBeLessThan(100000);
  s.addBot(assetId);
  expect(balance()).toBe(charged);
  s.updateBot(bot.id, { enabled: false });
  expect(state().game.bots[0].enabled).toBe(false);
  s.removeBot(bot.id);
  expect(state().game.bots).toEqual([]);
  s.buyBotPackage(BOT_PACKAGES[0].id, assetId);
  expect(state().game.bots[0].strategy).toBe(BOT_PACKAGES[0].strategy);
  s.addBotFromStrategy({ ...bot, riskPct: 2 });
  expect(state().game.bots).toHaveLength(1);
  const id = state().game.bots[0].id;
  s.rememberStrategy("s", bot.id);
  s.rememberStrategy("s", id);
  expect(state().game.publishedStrategies).toEqual([
    { strategyId: "s", botId: id },
  ]);
});
it("persists independent drawings and clears acknowledged career events", () => {
  const s = state();
  const d = { id: "a", kind: "level" as const, points: [{ t: 1, price: 100 }] };
  s.addDrawing(assetId, d);
  s.addDrawing(assetId, { ...d, id: "b" });
  s.removeDrawing(assetId, "b");
  expect(state().game.drawings[assetId]).toEqual([d]);
  s.clearDrawings(assetId);
  expect(state().game.drawings[assetId]).toEqual([]);
  expect(s.startContract("CT_DEMO")).toMatchObject({ ok: true });
  s.abandonContract();
  expect(state().game.contracts.active).toBeNull();
  expect(s.unlockPerk("PK_ORDERBOOK")).toMatchObject({ ok: true });
  expect(state().game.perks.unlocked).toContain("PK_ORDERBOOK");
  s.clearContractResult();
  s.clearDailyCompleted();
  s.clearStreakBonus();
  s.clearAchievements();
  s.clearSeizedItems();
  expect(state()).toMatchObject({
    streakBonus: null,
    game: {
      lastContractResult: null,
      lastDailyCompleted: [],
      lastAchievements: [],
      lastSeizedItems: [],
    },
  });
});
it("sends the correct game commands and treats server errors as failures", async () => {
  const config = {
    assetId,
    strategy: "trend",
    riskPct: 1,
    stopPct: 2,
    takePct: 3,
  };
  request.mockImplementation(async () => answer({ error: "offline" }, 503));
  const results = await Promise.all([
    api.signals.open(10),
    api.signals.close(),
    api.signals.subscribe("id", true),
    api.signals.unsubscribe("id"),
    api.signals.publish({ assetId, side: "short", price: 10 }),
    api.signals.fee("s", 15),
    api.listing.list("TEAM"),
    api.listing.place(10),
    api.strategies.publish({ name: "Test", price: 100, config }),
    api.strategies.buy("id"),
    api.strategies.report([]),
    api.joinTournament(123),
    api.sendChat({ channel: "general", text: "hello" }),
    api.updateProfile({ isPublic: false }),
  ]);
  expect(results.every((r) => !r.ok && r.error === "offline")).toBe(true);
  expect(request.mock.calls.map(([, init]) => JSON.parse(init.body))).toEqual([
    { action: "open", feePct: 10 },
    { action: "close" },
    { action: "subscribe", leaderId: "id", auto: true },
    { action: "unsubscribe", leaderId: "id" },
    { action: "publish", assetId, side: "short", price: 10 },
    { action: "fee", signalId: "s", profit: 15 },
    { action: "list", ticker: "TEAM" },
    { action: "place", quantity: 10 },
    { action: "publish", name: "Test", price: 100, config },
    { action: "buy", strategyId: "id" },
    { action: "report", records: [] },
    { equity: 123 },
    { channel: "general", text: "hello" },
    { isPublic: false },
  ]);
  expect(await api.fetchSeason()).toBeNull();
  expect(await api.fetchTournament()).toBeNull();
});
