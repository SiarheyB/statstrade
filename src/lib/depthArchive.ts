import { Prisma } from "@prisma/client";
import { EXCHANGES, MINUTE, MINUTES, type Reading, type SymbolName, type Interval } from "./depth";

// A recent hour may not have reached the archive yet. Read at most the last
// two hours of minutes, never both representations of the same hour. All
// deeper reads use one row per venue/hour, irrespective of snapshot frequency.
export function readArchivedDepth(
  symbol: SymbolName,
  interval: Interval,
  from: number,
  minute: number,
  db: Prisma.TransactionClient,
) {
  const step = MINUTES[interval];
  const end = new Date(minute + MINUTE);
  const recent = new Date(Math.max(from, Math.floor(minute / 3600000) * 3600000 - 3600000));
  const group = Prisma.sql`date_bin(${step}::int * interval '1 minute',bucket,'2000-01-03 UTC'::timestamptz)`;
  const start = new Date(from);
  // Aggregate per bucket first. Expanding 28 cells for each of 50,400
  // hourly rows in a weekly window would create 1.4M intermediate rows.
  const sums = Prisma.join(Array.from({ length: 28 }, (_, k) => Prisma.sql`sum(sums[${k + 1}::int])`));
  const counts = Prisma.join(Array.from({ length: 28 }, (_, k) => Prisma.sql`sum(counts[${k + 1}::int])`));
  return db.$queryRaw<Reading[]>`
    WITH hours AS (
      SELECT * FROM "ObDepthHour"
      WHERE symbol=${symbol} AND exchange IN (${Prisma.join(EXCHANGES)})
        AND bucket>=${start} AND bucket<${end} AND latest<${end}
      UNION ALL
      SELECT h.* FROM ob_depth_hours(${symbol},${recent},${end}) h
        WHERE NOT EXISTS (SELECT 1 FROM "ObDepthHour" a WHERE a.symbol=h.symbol AND a.exchange=h.exchange
          AND a.bucket=h.bucket AND a.latest<${end})
    ), buckets AS (
      SELECT exchange, ${group} AS t, sum(samples)::int AS samples, max(latest) AS latest,
        (array_agg(o ORDER BY bucket))[1] AS o,max(h) AS h,min(l) AS l,
        (array_agg(c ORDER BY bucket DESC))[1] AS c,
        ARRAY[${sums}] AS amounts, ARRAY[${counts}] AS ns,
        sum(buy) AS buy, sum(sell) AS sell, sum(trades)::float8 AS trades,
        CASE WHEN bool_and(delta IS NOT NULL) THEN sum(delta)::float8 END AS delta
      FROM hours GROUP BY exchange,2
    ), totals AS (
      SELECT exchange,t,k,amounts[k] AS amount,ns[k] AS n
      FROM buckets CROSS JOIN generate_series(1,28) k
    ), vectors AS (
      SELECT exchange,t,array_agg(CASE WHEN n>0 AND
        n*5 >= 4*least(${step},extract(epoch FROM (${end}::timestamptz-t))/60)
        THEN amount/n ELSE -1 END ORDER BY k) AS v
      FROM totals GROUP BY exchange,t
    )
    SELECT b.exchange,b.t,b.samples,b.latest,1 AS epoch,b.buy,b.sell,b.trades,b.delta AS "tradeDelta",
      coalesce(c.o,b.o) AS o,coalesce(c.h,b.h) AS h,coalesce(c.l,b.l) AS l,coalesce(c.c,b.c) AS c,
      vectors.v[1:14] AS levels,vectors.v[15:28] AS "innerLevels",
      (SELECT coalesce(sum(1 << (i-1)),0)::int FROM generate_series(1,14) i WHERE vectors.v[i]>=0) AS mask,
      d."bidDepthBps",d."askDepthBps"
    FROM buckets b JOIN vectors USING(exchange,t)
    LEFT JOIN "ObCandle" c ON c.symbol=${symbol} AND c.exchange=b.exchange AND c.interval=${interval} AND c.t=b.t
    LEFT JOIN "ObDepthMinute" d ON d.symbol=${symbol} AND d.exchange=b.exchange
      AND d.bucket=b.latest AND d.bucket=${new Date(minute)}
  `;
}
