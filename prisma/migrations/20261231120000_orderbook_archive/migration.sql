-- Keep legacy rows intact. A rolling deployment may write either format.
BEGIN;
ALTER TABLE "ObRollupBucket"
  ADD COLUMN "tickSize" double precision,
  ADD COLUMN ticks integer[] NOT NULL DEFAULT '{}',
  ADD COLUMN amounts double precision[] NOT NULL DEFAULT '{}',
  ADD CONSTRAINT ob_packed_pairs CHECK (cardinality(ticks)=cardinality(amounts)
    AND (cardinality(ticks)=0 OR "tickSize" > 0)) NOT VALID;

-- Prices and signed volumes are parallel arrays. Two entries at a tick
-- represent both sides. Consumers sum them exactly as for legacy rows.
CREATE VIEW "ObMinuteLevels" AS
  SELECT symbol,exchange,bucket,price,"volSum","bidSum","askSum" FROM "ObSnapshotRollup"
  UNION ALL
  SELECT b.symbol,b.exchange,b.bucket,x.tick*b."tickSize",abs(x.qty),greatest(x.qty,0),greatest(-x.qty,0)
  FROM "ObRollupBucket" b CROSS JOIN LATERAL unnest(b.ticks,b.amounts) x(tick,qty)
  WHERE b."tickSize" IS NOT NULL;

CREATE TABLE "ObBookChunk" (
  symbol text NOT NULL, exchange text NOT NULL, t timestamptz(3) NOT NULL,
  "lastT" timestamptz(3) NOT NULL, frames integer NOT NULL, levels integer NOT NULL,
  data bytea NOT NULL,
  PRIMARY KEY (symbol,exchange,t)
);
CREATE INDEX "ObBookChunk_t_idx" ON "ObBookChunk"(t);

CREATE TABLE "ObBookCheckpoint" (
  symbol text NOT NULL, exchange text NOT NULL, t timestamptz(3) NOT NULL,
  data bytea NOT NULL, PRIMARY KEY(symbol,exchange)
);

-- Optional second half of the vector holds independently observed inner
-- sub-bands. -1 always means unknown. Never synthesize old observations.
ALTER TABLE "ObDepthMinute" DROP CONSTRAINT "ObDepthMinute_levels_check",
  ADD CONSTRAINT "ObDepthMinute_levels_check" CHECK (cardinality(levels) IN (14,28)) NOT VALID;

CREATE TABLE "ObDepthHour" (
  symbol text NOT NULL, exchange text NOT NULL, bucket timestamptz(3) NOT NULL,
  samples smallint NOT NULL, latest timestamptz(3) NOT NULL,
  o double precision NOT NULL, h double precision NOT NULL, l double precision NOT NULL, c double precision NOT NULL,
  sums double precision[] NOT NULL, counts smallint[] NOT NULL,
  buy double precision, sell double precision, trades bigint, delta bigint,
  PRIMARY KEY (symbol,exchange,bucket)
);

-- One bounded pass over the minute rows. Keep independent denominators so a
-- 48-minute hour and a 60-minute hour never receive equal weight.
CREATE FUNCTION ob_depth_hours(pair text, lo timestamptz, hi timestamptz)
RETURNS SETOF "ObDepthHour" LANGUAGE sql STABLE AS $$
  WITH m AS MATERIALIZED (
    SELECT d.*,date_trunc('hour',d.bucket,'UTC') AS hr,
      t."buyVol",t."sellVol",t.trades
    FROM "ObDepthMinute" d
    LEFT JOIN "ObTradeRollup" t USING(symbol,exchange,bucket)
    WHERE d.symbol=pair AND d.exchange IN ('binance-spot','binance-futures')
      AND d.bucket >= lo AND d.bucket < hi
  ), base AS (
    SELECT exchange,hr,count(*)::smallint AS samples,max(bucket) AS latest,
      (array_agg(o ORDER BY bucket))[1] AS o,max(h) AS h,min(l) AS l,
      (array_agg(c ORDER BY bucket DESC))[1] AS c,
      sum("buyVol") AS buy,sum("sellVol") AS sell,sum(trades)::bigint AS trades,
      CASE WHEN bool_and(COALESCE(trades="tradeCount" AND "tradeDelta" IS NOT NULL,false))
           THEN sum("tradeDelta") END AS delta
    FROM m GROUP BY exchange,hr
  ), by_band AS (
    SELECT exchange,hr,k,sum(v) AS total,count(v)::smallint AS n
    FROM m CROSS JOIN generate_series(1,28) k
    CROSS JOIN LATERAL (SELECT CASE WHEN levels[k]>=0 AND
      (k>14 OR (mask & (1 << (k-1)))<>0) THEN levels[k]::float8 END AS v) observed
    GROUP BY exchange,hr,k
  ), vectors AS (
    SELECT exchange,hr,array_agg(coalesce(total,0) ORDER BY k) AS sums,
      array_agg(n ORDER BY k) AS counts
    FROM by_band GROUP BY exchange,hr
  )
  SELECT pair,b.exchange,hr,samples,latest,o,h,l,c,sums,counts,buy,sell,trades,delta
  FROM base b JOIN vectors USING(exchange,hr)
$$;
COMMIT;
