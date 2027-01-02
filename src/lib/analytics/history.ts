import { prisma } from "@/lib/db";
import { analyzeClosedTrade } from "./mfe";

// The migration enqueues only pre-release values and missing history.
// Keep the original values if no trustworthy replacement is available.
export async function refreshHistory() {
  for (;;) {
    const batch = await prisma.mfeHistory.findMany({
      where: { status: "pending" }, take: 25, orderBy: { tradeId: "asc" },
      select: { trade: true },
    });
    if (!batch.length) return;
    for (const { trade } of batch) {
      let check = await analyzeClosedTrade(trade);
      if ("reason" in check && check.reason === "exchange") {
        await new Promise(resolve => setTimeout(resolve, 3000));
        check = await analyzeClosedTrade(trade);
      }
      const outcome = check;
      await prisma.$transaction(async tx => {
        const claimed = await tx.mfeHistory.updateMany({
          where: { tradeId: trade.id, status: "pending" },
          data: { status: "reason" in outcome ? outcome.reason : "verified" },
        });
        if (!claimed.count || "reason" in outcome) return;
        const saved = await tx.trade.updateMany({
          where: { id: trade.id, mfeAt: trade.mfeAt },
          data: { ...outcome.result, mfeAt: new Date(), mfeAttempts: 0 },
        });
        if (!saved.count) await tx.mfeHistory.update({
          where: { tradeId: trade.id }, data: { status: "superseded" },
        });
      });
    }
  }
}
