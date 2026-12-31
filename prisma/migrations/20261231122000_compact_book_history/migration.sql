-- Keep counter and price vectors in one row. The vectors supersede any
-- legacy price rows for this exact feed and bucket, without rewriting history.
BEGIN;
ALTER TABLE "ObRollupBucketH"
  ADD COLUMN prices double precision[] NOT NULL DEFAULT '{}',
  ADD COLUMN bids double precision[] NOT NULL DEFAULT '{}',
  ADD COLUMN asks double precision[] NOT NULL DEFAULT '{}',
  ADD CONSTRAINT ob_book_pairs_h CHECK (
    cardinality(prices)=cardinality(bids) AND cardinality(prices)=cardinality(asks)) NOT VALID;

CREATE VIEW "ObHourLevels" AS
  SELECT s.symbol,s.exchange,s.bucket,s.price,s."volSum",s."bidSum",s."askSum"
  FROM "ObSnapshotRollupH" s
  WHERE NOT EXISTS (
    SELECT 1 FROM "ObRollupBucketH" b
    WHERE b.symbol=s.symbol AND b.exchange=s.exchange AND b.bucket=s.bucket AND cardinality(b.prices)>0
  )
  UNION ALL
  SELECT b.symbol,b.exchange,b.bucket,x.p,x.bid+x.ask,x.bid,x.ask
  FROM "ObRollupBucketH" b CROSS JOIN LATERAL unnest(b.prices,b.bids,b.asks) x(p,bid,ask)
  WHERE cardinality(b.prices)>0;

ALTER TABLE "ObRollupBucketD"
  ADD COLUMN prices double precision[] NOT NULL DEFAULT '{}',
  ADD COLUMN bids double precision[] NOT NULL DEFAULT '{}',
  ADD COLUMN asks double precision[] NOT NULL DEFAULT '{}',
  ADD CONSTRAINT ob_book_pairs_d CHECK (
    cardinality(prices)=cardinality(bids) AND cardinality(prices)=cardinality(asks)) NOT VALID;

CREATE VIEW "ObDayLevels" AS
  SELECT s.symbol,s.exchange,s.bucket,s.price,s."volSum",s."bidSum",s."askSum"
  FROM "ObSnapshotRollupD" s
  WHERE NOT EXISTS (
    SELECT 1 FROM "ObRollupBucketD" b
    WHERE b.symbol=s.symbol AND b.exchange=s.exchange AND b.bucket=s.bucket AND cardinality(b.prices)>0
  )
  UNION ALL
  SELECT b.symbol,b.exchange,b.bucket,x.p,x.bid+x.ask,x.bid,x.ask
  FROM "ObRollupBucketD" b CROSS JOIN LATERAL unnest(b.prices,b.bids,b.asks) x(p,bid,ask)
  WHERE cardinality(b.prices)>0;

-- The original seed inserted BTC and ETH in one statement, then copied
-- the exact same timestamp to futures. Leave edited presets untouched.
-- The old collector can still be running during migration. Keep legacy
-- thresholds active until a feed is actually using compact storage.
ALTER TABLE "CollectorConfig" ADD COLUMN "compactDefault" boolean NOT NULL DEFAULT false;
UPDATE "CollectorConfig" c SET "compactDefault"=true
WHERE c.market IN ('spot','futures') AND NOT c."collectAll"
  AND (c.symbol,c."minCoins") IN (('BTCUSDT',500),('ETHUSDT',5000))
  AND EXISTS (
    SELECT 1 FROM "CollectorConfig" s WHERE s."updatedAt"=c."updatedAt"
      AND s.symbol<>c.symbol AND (s.symbol,s."minCoins") IN (('BTCUSDT',500),('ETHUSDT',5000))
  )
  AND NOT EXISTS (
    SELECT 1 FROM "AdminAudit" a WHERE a.action='collector.config.update'
      AND (a.detail LIKE '%'||c.symbol||'/'||c.market||'=%' OR a.detail LIKE '%'||c.symbol||'=%')
  );
COMMIT;
