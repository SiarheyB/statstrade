import { readArchivedDepth } from "./depthArchive";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import {
  EXCHANGES,
  HISTORY,
  MINUTE,
  align,
  calculatePanel,
  MINUTES,
  WINDOW,
  type DepthFrame,
  type Interval,
  type Reading,
  type SymbolName,
} from "./depth";

export async function readDepth(
  symbol: SymbolName,
  interval: Interval,
  from: number,
  minute: number,
  db: Prisma.TransactionClient = prisma,
) {
  const step = MINUTES[interval];
  if (step >= 240) return readArchivedDepth(symbol,interval,from,minute,db);
  const where = Prisma.sql`symbol=${symbol} AND exchange IN (${Prisma.join(EXCHANGES)})
    AND bucket BETWEEN ${new Date(from)} AND ${new Date(minute)}`;
  const group = Prisma.sql`date_bin(${step}::int * interval '1 minute',bucket,'2000-01-01 UTC'::timestamptz)`;
  // Unroll the fixed 14 columns rather than expanding every minute into 14 records.
  const averages = Prisma.join(
    Array.from({ length: 14 }, (_, i) => {
      const field = Prisma.sql`levels[${i + 1}::int]`;
      return Prisma.sql`CASE WHEN MIN(${field})<0 THEN -1 ELSE AVG(${field}) END`;
    }),
  );
  const inner = Prisma.join(Array.from({length:14}, (_,i) => {
    const field = Prisma.sql`levels[${i+15}::int]`;
    return Prisma.sql`CASE WHEN count(${field})=count(*) AND min(${field})>=0 THEN avg(${field}) ELSE -1 END`;
  }));
  return db.$queryRaw<Reading[]>`
    WITH depth AS (
      SELECT exchange, ${group} AS t, count(*)::int AS samples,MAX(bucket) AS latest,
        -- During rollout the coverage columns may not exist yet. Missing keys yield NULL.
        -- FILTER runs before to_jsonb, so only the last minute per venue is converted.
        MAX((to_jsonb(dm)->>'bidDepthBps')::smallint) FILTER (WHERE bucket=${new Date(minute)}) AS "bidDepthBps",
        MAX((to_jsonb(dm)->>'askDepthBps')::smallint) FILTER (WHERE bucket=${new Date(minute)}) AS "askDepthBps",
        CASE WHEN MIN(epoch)=MAX(epoch) THEN MIN(epoch) END AS epoch,
        SUM("tradeCount") AS prints, SUM("tradeDelta")::float8 AS delta,
        bit_and(mask) AS mask, ARRAY[${averages}] AS levels, ARRAY[${inner}] AS "innerLevels",
        (array_agg(o ORDER BY bucket))[1] AS o, MAX(h) AS h, MIN(l) AS l,
        (array_agg(c ORDER BY bucket DESC))[1] AS c
      FROM "ObDepthMinute" dm WHERE ${where} GROUP BY 1,2
    ), tape AS (
      SELECT exchange, ${group} AS t, SUM("buyVol") AS buy, SUM("sellVol") AS sell,
             SUM(trades)::float8 AS trades
      FROM "ObTradeRollup" WHERE ${where} GROUP BY 1,2
    ), candle AS (
      SELECT exchange,t,o,h,l,c FROM "ObCandle"
      WHERE symbol=${symbol} AND exchange IN (${Prisma.join(EXCHANGES)}) AND interval=${interval}
        AND t BETWEEN ${new Date(from)} AND ${new Date(minute)}
    )
    SELECT exchange,t, d.levels,d."innerLevels",d.mask,d.epoch,d.samples,d.latest,d."bidDepthBps",d."askDepthBps",
           COALESCE(k.o,d.o) AS o, COALESCE(k.h,d.h) AS h, COALESCE(k.l,d.l) AS l, COALESCE(k.c,d.c) AS c,
           f.buy,f.sell,f.trades,
           CASE WHEN d.prints=f.trades THEN d.delta END AS "tradeDelta"
    FROM depth d FULL JOIN tape f USING (exchange,t) FULL JOIN candle k USING (exchange,t)
  `;
}

type Bin = { exchange: string; price: number; delta: number };
export async function readProfile(
  symbol: SymbolName,
  interval: Interval,
  from: number,
  until: number,
  db: Prisma.TransactionClient = prisma,
) {
  const coarse = MINUTES[interval] >= 240;
  const step = (symbol === "BTCUSDT" ? 10 : 1) * (MINUTES[interval] >= 60 ? 5 : 1);
  // Footprint buckets are 5 minutes. Bound both price grouping and output per venue.
  return db.$queryRaw<Bin[]>`
    WITH bins AS (
      SELECT exchange, ROUND(price/${step}::float8)*${step}::float8 AS price,
             SUM("buyVol"-"sellVol") AS delta
      FROM ${coarse ? Prisma.sql`"ObFootprintRollupH"` : Prisma.sql`"ObFootprintRollup"`}
      WHERE symbol=${symbol} AND exchange IN (${Prisma.join(EXCHANGES)})
        AND bucket>=${new Date(from)} AND bucket<${new Date(until)}
      GROUP BY 1,2
    )
    SELECT exchange,price,delta FROM (
      SELECT *, row_number() OVER (PARTITION BY exchange ORDER BY ABS(delta) DESC,price) AS rn FROM bins
    ) r WHERE rn<=240 ORDER BY exchange,price
  `;
}

export function createDepthReader(read = readDepth, profile = readProfile) {
  const cache = new Map<
    string,
    { minute: number; rows: Reading[]; profileAt: number; bins: Bin[]; refreshedAt: number }
  >();
  return async (symbol: SymbolName, interval: Interval, minute: number): Promise<DepthFrame> => {
    const key = symbol + interval;
    const prev = cache.get(key);
    const step = MINUTES[interval] * MINUTE;
    const start = align(minute, step) - (WINDOW + HISTORY - 1) * step;
    const from =
      prev && prev.minute < minute ? Math.max(start, align(prev.minute - 3 * MINUTE, step)) : start;
    let retained = prev?.rows.filter((r) => +r.t >= start && +r.t < from) ?? [];
    const profileAt = align(minute + MINUTE, (step >= 240 * MINUTE ? 60 : 5) * MINUTE);
    const tail = await read(symbol, interval, from, minute);
    // A cold feed can acquire historical bars after an empty response. Read the
    // missing prefix once and invalidate clients that still hold the empty range.
    const backfilled =
      prev &&
      from > start &&
      EXCHANGES.some(
        (venue) =>
          tail.some((r) => r.exchange === venue && +r.t <= prev.minute && r.levels) &&
          !prev.rows.some((r) => r.exchange === venue && r.levels),
      );
    if (backfilled) retained = await read(symbol, interval, start, from - MINUTE);
    const refreshedAt = backfilled || !prev || from === start ? minute : prev.refreshedAt;
    const bins =
      !backfilled && prev?.profileAt === profileAt
        ? prev.bins
        : await profile(symbol, interval, profileAt - Math.min(WINDOW * step, 30 * 86400000), profileAt);
    const rows = retained.concat(tail);
    if ((cache.get(key)?.minute ?? 0) <= minute)
      cache.set(key, { minute, rows, profileAt, bins, refreshedAt });
    return {
      symbol,
      interval,
      minute,
      profileAt,
      refreshedAt,
      panels: EXCHANGES.map((exchange) => {
        // Never reuse an earlier minute's coverage when the current book is unavailable.
        const latest = tail.find(r => r.exchange === exchange && r.latest?.getTime() === minute);
        const bid = latest?.bidDepthBps, ask = latest?.askDepthBps;
        return {
          exchange,
          coverage: bid != null && ask != null ? [bid, ask] : undefined,
          bars: calculatePanel(rows, exchange, interval, minute),
          profile: bins.filter((b) => b.exchange === exchange).map((b) => [b.price, +b.delta.toPrecision(6)]),
        };
      }),
    };
  };
}
