import { beforeAll, afterAll, it, expect, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import * as social from "../social";
import * as copy from "../copytrading";
import * as bank from "../bank";
import * as market from "../marketStore";
import { tickBots, ensureBots } from "../bots";
import * as bots from "@/app/api/admin/game/bots/route";

vi.mock("@/lib/game/openrouter", () => ({
  openRouterConfigured: () => false,
  askModel: vi.fn(),
}));
vi.mock("@/lib/admin", () => ({
  getAdminSession: async () => ({}),
  recordAudit: vi.fn(),
  notFound: () => new Response(null, { status: 404 }),
}));
const schema = vi.hoisted(
  () => "world_" + crypto.randomUUID().replaceAll("-", ""),
);
vi.mock("@/lib/db", async () => {
  const { PrismaClient } = await import("@prisma/client");
  const url = new URL(process.env.DATABASE_URL!);
  url.searchParams.set("schema", schema);
  return { prisma: new PrismaClient({ datasourceUrl: url.href }) };
});
const source = new PrismaClient();
let created = false;
beforeAll(async () => {
  // Clone only the table definitions. The simulated world never uses the shared players or market.
  const tables = await source.$queryRaw<
    { name: string }[]
  >`SELECT tablename AS name FROM pg_tables WHERE schemaname=current_schema() AND (tablename ~ '^Game[A-Za-z]+$' OR tablename='FeatureConfig')`;
  await source.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
  created = true;
  for (const { name } of tables)
    await source.$executeRawUnsafe(
      `CREATE TABLE "${schema}"."${name}" (LIKE "${name}" INCLUDING ALL)`,
    );
  expect(await prisma.$queryRaw`SELECT current_schema() AS name`).toEqual([
    { name: schema },
  ]);
});
afterAll(async () => {
  await prisma.$disconnect();
  if (created)
    await source.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`);
  await source.$disconnect();
});
const player = (nickname: string) =>
  prisma.gamePlayer.create({
    data: {
      nickname,
      isPublic: true,
      equity: 100000,
      prestige: 1000,
      contractsPassed: 10,
      reliability: 100,
    },
  });
const assetId = "CRY_KRYPTON";
it("serializes concurrent chat sends and keeps removed messages for moderation", async () => {
  const { id, nickname } = await player("Chat");
  const send = (drawings: unknown) =>
    social.postMessage(id, nickname, "general", "  an   idea ", {
      assetId,
      drawings,
    });
  expect(await send(["x".repeat(8000)])).toMatchObject({ error: "too_long" });
  const sent = await Promise.all([send([1]), send([1])]);
  expect(sent.filter((r) => r.ok)).toHaveLength(1);
  expect(sent).toContainEqual({ ok: false, error: "too_fast" });
  const [msg] = await social.readMessages("general");
  expect(msg).toMatchObject({ text: "an idea", drawings: [1], assetId });
  expect(await social.clearsAt("general")).toBe(
    msg.createdAt + social.lifetimeOf("general"),
  );
  expect(await social.removeMessage(msg.id)).toBe(true);
  expect(await social.readMessages("general")).toEqual([]);
  await social.mutePlayer(id, 20);
  expect(await send([])).toMatchObject({ error: "muted" });
  expect(await social.recentMessagesForReview()).toMatchObject([
    { removed: true, author: { nickname } },
  ]);
  expect(await social.mutePlayer(id, 0)).toBeNull();
  expect(
    await social.purgeExpiredChats(
      msg.createdAt + social.lifetimeOf("general"),
    ),
  ).toEqual([{ channel: "general", removed: 1 }]);
});
it("credits a strategy once when a buyer double clicks and validates performance", async () => {
  const a = await player("Author"),
    b = await player("Buyer");
  const config = {
    assetId,
    strategy: "trend",
    riskPct: 1,
    stopPct: 2,
    takePct: 3,
  };
  const pub = await social.publishStrategy(
    a.id,
    a.nickname,
    "  My   strategy  ",
    "demo",
    50,
    config,
  );
  if (!pub.ok) throw Error(pub.error);
  const strategyId = pub.value.id;
  const buy = () => social.buyStrategy(b.id, b.nickname, strategyId);
  expect(await Promise.all([buy(), buy()])).toEqual(
    expect.arrayContaining([
      { ok: false, error: "already_bought" },
      { ok: true, value: { name: "My strategy", price: 50, config } },
    ]),
  );
  expect(
    await prisma.gamePlayer.findUnique({ where: { id: a.id } }),
  ).toMatchObject({ pendingPayout: 50 });
  const record = { strategyId, trades: 20, avgPnl: 2, winRate: 0.6 };
  expect(await social.reportStrategyRecords(b.id, [record])).toBe(0);
  expect(
    await social.reportStrategyRecords(a.id, [
      record,
      { ...record, avgPnl: NaN },
    ]),
  ).toBe(1);
  expect(await social.listStrategies(b.id)).toMatchObject([
    { owned: true, purchases: 1, record: { winRate: 0.6 } },
  ]);
});
it("locks the original subscription price and caps concurrent settlements", async () => {
  const a = await player("Leader"),
    b = await player("Follower");
  const follow = () => copy.subscribe(b.id, a.id, true);
  expect(await follow()).toMatchObject({ error: "not_open" });
  await copy.setSignalsOpen(a.id, true, 10);
  expect(await Promise.all([follow(), follow()])).toEqual(
    Array(2).fill({ ok: true, value: { feePct: 10 } }),
  );
  await copy.setSignalsOpen(a.id, true, 20);
  expect(await follow()).toMatchObject({ value: { feePct: 10 } });
  await copy.publishSignal(a.id, { assetId, side: "short", price: 45 });
  const [s] = (await copy.feedFor(b.id)).signals;
  expect(s).toMatchObject({ auto: true, feePct: 10, side: "short" });
  const pay = () => copy.payLeaderFee(b.id, s.id, 90000);
  const payments = await Promise.all([pay(), pay()]);
  expect(payments[0] + payments[1]).toBe(10000);
  expect(await copy.leaders(b.id)).toMatchObject([
    { successRatePct: 100, followers: 1 },
  ]);
  await copy.unsubscribe(b.id, a.id);
  expect(await copy.feedFor(b.id)).toEqual({ signals: [], subscriptions: [] });
  expect(await pay()).toBe(0);
});
it("tracks loans, bond maturity and share holdings", async () => {
  const { id } = await player("Borrower");
  const banks = await Promise.all(
    Array.from({ length: 5 }, () => bank.getBank()),
  );
  expect(new Set(banks.map((b) => b.id)).size).toBe(1);
  const loan = await bank.takeBankLoan(id, 0, { amount: 500, termDays: 7 });
  if (!loan.ok) throw Error(loan.error);
  expect((await bank.bankSummary(id, 0)).loans).toHaveLength(1);
  expect(await bank.repayBankLoan(id, loan.value.id)).toMatchObject({
    ok: true,
  });
  expect(await bank.repayBankLoan(id, loan.value.id)).toMatchObject({
    ok: false,
  });
  const bond = await bank.buyBond(id, 1000, 7);
  if (!bond.ok) throw Error(bond.error);
  expect(await bank.redeemBond(id, bond.value.id)).toMatchObject({ ok: false });
  expect(
    await bank.redeemBond(id, bond.value.id, bond.value.maturesAt + 1),
  ).toMatchObject({ ok: true, value: { payout: bond.value.payout } });
  expect(await bank.tradeBankShares(id, 3, 100)).toMatchObject({
    value: { shares: 3 },
  });
  await Promise.all([
    bank.tradeBankShares(id, 2, 100),
    bank.tradeBankShares(id, 1, 100),
  ]);
  expect((await bank.getBank()).sharesSold).toBe(6);
  const sales = await Promise.all([
    bank.tradeBankShares(id, -7, 100),
    bank.tradeBankShares(id, -7, 100),
  ]);
  expect(sales.filter((s) => s.ok)).toHaveLength(1);
  expect((await bank.getBank()).sharesSold).toBe(0);
  expect(await bank.tradeBankShares(id, 3, 100)).toMatchObject({
    value: { shares: 3 },
  });
  expect(await bank.tradeBankShares(id, -2, 100)).toMatchObject({
    value: { shares: 1 },
  });
});
const now = Date.now();
it("builds a consistent price history on concurrent reads across timeframes", async () => {
  await market.getMarket();
  await prisma.gameMarket.update({
    where: { id: "world" },
    data: {
      seed: "test",
      startedAt: new Date(Math.floor(now / 3600000) * 3600000 - 72 * 3600000),
    },
  });
  const frames = Object.keys(market.TIMEFRAMES);
  const series = await Promise.all(
    frames.map((tf) => market.readCandles(assetId, tf, 20, now)),
  );
  for (const bars of series) {
    expect(bars.length).toBeGreaterThan(0);
    expect(bars.length).toBeLessThanOrEqual(20);
    expect(
      bars.every((b, i) => b.t <= now && (!i || b.t > bars[i - 1].t)),
    ).toBe(true);
  }
  const quotes = await market.readQuotes([assetId, assetId, "unknown"], now);
  expect(Object.keys(quotes)).toEqual([assetId]);
  expect(quotes[assetId].price).toBeCloseTo(series[0].at(-1)!.c);
});
it("runs a local bot cycle without network calls and avoids duplicate ticks", async () => {
  const n = await ensureBots();
  expect(n).toBeGreaterThan(0);
  expect(await ensureBots()).toBe(0);
  await prisma.gamePlayer.updateMany({
    where: { isBot: true },
    data: { lastBotActAt: null },
  });
  const result = await tickBots(now);
  expect(result).toEqual({ moved: n, spoke: 0 });
  expect(await tickBots(now)).toEqual({ moved: 0, spoke: 0 });
}, 30000);
it("creates, pauses, resets and removes an admin bot", async () => {
  const url = "http://localhost/api/admin/game/bots";
  const req = (data: unknown) =>
    new Request(url, { method: "POST", body: JSON.stringify(data) });
  const create = () => bots.POST(req({ nickname: "Tester", skillPct: 70 }));
  const { id } = await (await create()).json();
  expect(id).toBeTruthy();
  expect((await create()).status).toBe(400);
  expect(
    (await bots.PATCH(req({ id, active: false, resetEquity: 12345 }))).ok,
  ).toBe(true);
  expect((await (await bots.GET()).json()).bots).toContainEqual(
    expect.objectContaining({ id, equity: 12345, active: false }),
  );
  const del = () => bots.DELETE(new Request(url + "?id=" + id));
  expect((await del()).ok).toBe(true);
  expect((await del()).status).toBe(404);
});
