BEGIN;
CREATE TABLE "MfeHistory" (
  "tradeId" TEXT PRIMARY KEY REFERENCES "Trade"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  "previous" JSONB NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending'
);
CREATE INDEX "MfeHistory_status_tradeId_idx" ON "MfeHistory" ("status", "tradeId");
-- Snapshot the old metrics only. Rebuilt trades use the new calculation already.
INSERT INTO "MfeHistory" ("tradeId", "previous")
SELECT id, jsonb_build_object('mfeAt',"mfeAt",'mfeAttempts',"mfeAttempts",'mfePct',"mfePct",
  'maePct',"maePct",'bestPrice',"bestPrice",'capturedPct',"capturedPct")
FROM "Trade"
WHERE "mfeAt" IS NULL OR "mfeAt" < (
  SELECT max(finished_at) AT TIME ZONE 'UTC' FROM "_prisma_migrations"
  WHERE migration_name='20270102153000_trade_demo_source' AND rolled_back_at IS NULL
);
COMMIT;
