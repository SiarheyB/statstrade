// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import type { Prisma } from "@prisma/client";
import { queryTrades } from "../analytics/tradeList";
import { refreshCalendar } from "../econcal";

// Execute the actual SQL on a single connection. ORM operations outside the
// SQL under test must never prune events or change settings in the test DB.
let connection: Prisma.TransactionClient;
vi.mock("@/lib/db", () => ({
  prisma: {
    exchangeAccount: { findMany: async () => [{ id: "qa" }] },
    tradeAnnotation: { findMany: async () => [] },
    economicEvent: { findMany: async () => [], deleteMany: async () => ({ count: 0 }) },
    $queryRaw: (query: Prisma.Sql | TemplateStringsArray, ...args: unknown[]) =>
      connection.$queryRaw(query, ...args),
    $executeRaw: (query: Prisma.Sql) => connection.$executeRaw(query),
  },
}));
vi.mock("@/lib/featureConfig", () => ({ getFeatureConfig: async () => ({ enabled: true }) }));
afterEach(() => vi.unstubAllGlobals());

it.each(["UTC", "Europe/Minsk"])("keeps trade boundaries and calendar timestamps in UTC under %s", async zone => {
  const { prisma } = await vi.importActual<typeof import("../db")>("../db");
  const from = "2026-12-27T21:00:00.000Z";
  const to = "2026-12-28T21:00:00.000Z";
  vi.stubGlobal("fetch", async () => Response.json([{ country: "USD", title: "Test", date: from, impact: "High" }]));
  await prisma.$transaction(async tx => {
    connection = tx;
    await tx.$queryRaw`SELECT set_config('TimeZone', ${zone}, true)`;
    await tx.$executeRaw`CREATE TEMP TABLE "EconomicEvent" (LIKE public."EconomicEvent" INCLUDING INDEXES) ON COMMIT DROP`;
    await tx.$executeRaw`CREATE TEMP TABLE "Trade" (LIKE public."Trade" INCLUDING DEFAULTS) ON COMMIT DROP`;
    await tx.$executeRaw`CREATE TEMP TABLE "ImportedTrade" (LIKE public."ImportedTrade") ON COMMIT DROP`;
    await tx.$executeRaw`INSERT INTO "Trade" (id,"accountId",symbol,base,quote,market,exchange,side,
      "entryTime","exitTime",qty,"entryPrice","exitPrice","grossPnl",fees,"netPnl","returnPct","fillCount",result)
      SELECT i::text,'qa','BTCUSDT','BTC','USDT','spot','binance','long',
      '2026-12-26'::timestamp,'2026-12-27 21:00'::timestamp + i * interval '1 millisecond',
      1,1,2,1,0,1,100,2,'win' FROM unnest(ARRAY[-1,0,86399999,86400000]) AS i`;
    const page = await queryTrades("qa", {
      accountId: "all", symbol: "all", market: "everything", side: "all", result: "all",
      entryPoint: "all", entryType: "all", mistake: "all", pattern: "all", from, to,
    }, "exitTime", "asc", { all: true });
    expect(page.total).toBe(2);
    expect(page.trades.map(t => t.id)).toEqual(["0", "86399999"]);
    for (let i = 0; i < 2; i++) {
      expect(await refreshCalendar()).toMatchObject([{ upserted: 1 }]);
      const rows = await tx.$queryRaw`SELECT "time", "createdAt" = (NOW() AT TIME ZONE 'UTC')::timestamp(3) AS created,
        "updatedAt" = (NOW() AT TIME ZONE 'UTC')::timestamp(3) AS updated FROM "EconomicEvent"`;
      expect(rows).toEqual([{ time: new Date(from), created: true, updated: true }]);
    }
  });
});
