// Run from the project root with DATABASE_URL set and migrations applied.
// npx tsx scripts/recheck-analytics.ts                    (local counts only)
// npx tsx scripts/recheck-analytics.ts --account=<id>     (verify public OHLCV)
// Add --apply to replace verified values for that account. No calendar writes.
import { prisma } from "../src/lib/db";
import { analyzeClosedTrade } from "../src/lib/analytics/mfe";

async function main() {
  const args = process.argv.slice(2);
  const accountId = args.find(arg => arg.startsWith("--account="))?.slice(10);
  const apply = args.includes("--apply");
  if (args.some(arg => arg !== "--apply" && !arg.startsWith("--account=")) || (args.length && !accountId)) {
    throw new Error("Usage: recheck-analytics.ts [--account=<id> [--apply]]");
  }
  const [cutoff] = await prisma.$queryRaw<{ at: Date }[]>`
    SELECT finished_at AS at FROM "_prisma_migrations"
    WHERE migration_name = '20270102153000_trade_demo_source'
      AND finished_at IS NOT NULL AND rolled_back_at IS NULL
    ORDER BY finished_at DESC LIMIT 1`;
  if (!cutoff) throw new Error("Apply the trade source migration first.");
  // A repeated event can be legitimate. Never infer a corrected timestamp
  // from the difference alone, especially when the source has rescheduled it.
  const [calendar] = await prisma.$queryRaw<{ zone: string; futureUpdates: number; possiblePairs: number }[]>`
    WITH ordered AS (
      SELECT "time", "updatedAt",
        lag("time") OVER (PARTITION BY currency, title ORDER BY "time") AS prev
      FROM "EconomicEvent"
    )
    SELECT current_setting('TimeZone') AS zone,
      count(*) FILTER (WHERE "updatedAt" > (now() AT TIME ZONE 'UTC') + interval '1 minute')::int AS "futureUpdates",
      count(*) FILTER (WHERE "time" - prev BETWEEN interval '30 minutes' AND interval '14 hours'
        AND mod(extract(epoch FROM "time" - prev), 1800) = 0)::int AS "possiblePairs"
    FROM ordered`;
  const where = { accountId, isDemo: false, mfeAt: { lt: cutoff.at } };
  const legacy = await prisma.trade.count({ where });
  console.log(JSON.stringify({ calendar, legacy, cutoff: cutoff.at, apply }));
  if (!accountId) return;

  const totals = { checked: 0, changed: 0, verified: 0, written: 0, conflicts: 0, skipped: {} as Record<string, number> };
  let after = "";
  while (true) {
    const rows = await prisma.trade.findMany({
      where: { ...where, id: { gt: after } }, orderBy: { id: "asc" }, take: 50,
    });
    if (!rows.length) break;
    for (const trade of rows) {
      after = trade.id;
      totals.checked++;
      const analysis = await analyzeClosedTrade(trade);
      if ("reason" in analysis) {
        totals.skipped[analysis.reason] = (totals.skipped[analysis.reason] ?? 0) + 1;
        continue;
      }
      const result = analysis.result;
      totals.verified++;
      if (result.mfePct !== trade.mfePct || result.maePct !== trade.maePct ||
          result.bestPrice !== trade.bestPrice || result.capturedPct !== trade.capturedPct) totals.changed++;
      if (!apply) continue;
      // Do not write to a trade rebuilt or updated during an exchange request.
      const saved = await prisma.trade.updateMany({
        where: { id: trade.id, accountId, isDemo: false, mfeAt: trade.mfeAt },
        data: { ...result, mfeAt: new Date(), mfeAttempts: 0 },
      });
      if (saved.count) totals.written++;
      else totals.conflicts++;
    }
  }
  console.log(JSON.stringify(totals));
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : "Analytics check failed");
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
