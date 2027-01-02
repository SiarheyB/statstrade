-- Only the reserved fill ID prefix identifies generated data. demoTrading
-- means a sandbox API key and still requires genuine market candles.
ALTER TABLE "Trade" ADD COLUMN "isDemo" BOOLEAN NOT NULL DEFAULT false;

-- Requeue old generated trades, including previously exhausted attempts and
-- accidental matches against live prices. Real accounts can contain demo fills.
UPDATE "Trade" AS t
SET "isDemo" = true, "mfeAt" = NULL, "mfeAttempts" = 0,
    "mfePct" = NULL, "maePct" = NULL, "capturedPct" = NULL, "bestPrice" = NULL
WHERE EXISTS (
  SELECT 1 FROM "Fill" AS f
  WHERE f."tradeId" LIKE 'demo-%'
    AND f."accountId" = t."accountId"
    AND f."market" = t."market" AND f."symbol" = t."symbol"
    AND f."timestamp" BETWEEN t."entryTime" AND t."exitTime"
);
