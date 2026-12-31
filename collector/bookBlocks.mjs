import { insertChunked } from "./flush.mjs";
import { deflateSync, inflateSync } from "node:zlib";

// A self-contained minute. The first frame is a snapshot, then only changes
// (including explicit deletions). A price dictionary avoids repeating prices.
// Deflate adds a checksum. The binary representation preserves float64 exactly.
const MAGIC = 0x4f424b01; // OBK version 1
const MAX_BYTES = 16 * 1024 * 1024;
const MAX_LEVELS = 1_000_000;
const invalid = () => {
  throw new Error("Invalid order book block");
};

export function encodeFrames(frames) {
  const keys = new Map();
  let total = 0;
  if (!frames.length || frames.length > 65535) invalid();
  for (const { levels } of frames) {
    total += levels.length;
    for (const [price] of levels) {
      if (!Number.isFinite(price) || price <= 0) invalid();
      if (!keys.has(price)) keys.set(price, keys.size);
    }
  }
  if (keys.size > 65535 || total > MAX_LEVELS) invalid();
  const raw = Buffer.allocUnsafe(Math.min(MAX_BYTES, 8 + keys.size * 8 + frames.length * 12 + total * 22));
  let pos = 0;
  const u16 = (n) => {
    pos = raw.writeUInt16LE(n, pos);
  };
  const f64 = (n) => {
    pos = raw.writeDoubleLE(n, pos);
  };
  pos = raw.writeUInt32LE(MAGIC, pos);
  u16(keys.size);
  u16(frames.length);
  for (const p of keys.keys()) f64(p);
  let prev = new Map();
  for (const { t, levels } of frames) {
    if (!Number.isSafeInteger(t)) invalid();
    f64(t);
    const countAt = pos;
    pos += 4;
    let changes = 0;
    const next = new Map();
    for (const row of levels) {
      const [price, bid, ask] = row;
      if (next.has(price) || !Number.isFinite(bid + ask) || bid < 0 || ask < 0 || !(bid + ask > 0)) invalid();
      next.set(price, row);
      const old = prev.get(price);
      if (old && old[1] === bid && old[2] === ask) continue;
      u16(keys.get(price));
      pos = raw.writeUInt8(1, pos);
      f64(bid);
      f64(ask);
      changes++;
    }
    for (const price of prev.keys()) {
      if (next.has(price)) continue;
      u16(keys.get(price));
      // Reserved deletion marker, distinct from a missing side.
      pos = raw.writeUInt8(0xff, pos);
      changes++;
    }
    raw.writeUInt32LE(changes, countAt);
    prev = next;
  }
  return deflateSync(raw.subarray(0, pos), { level: 3 });
}

export function decodeFrames(data) {
  const raw = inflateSync(data, { maxOutputLength: MAX_BYTES });
  let pos = 0;
  const u16 = () => {
    pos += 2;
    return raw.readUInt16LE(pos - 2);
  };
  const u32 = () => {
    pos += 4;
    return raw.readUInt32LE(pos - 4);
  };
  const f64 = () => {
    pos += 8;
    return raw.readDoubleLE(pos - 8);
  };
  if (u32() !== MAGIC) invalid();
  const n = u16(),
    count = u16();
  const prices = Array.from({ length: n }, f64);
  const levels = new Map(),
    frames = [];
  let total = 0;
  for (let i = 0; i < count; i++) {
    const t = f64(),
      changes = u32();
    if (changes > n || !Number.isSafeInteger(t)) invalid();
    for (let j = 0; j < changes; j++) {
      const price = prices[u16()];
      if (!(price > 0 && Number.isFinite(price))) invalid();
      const kind = raw[pos++];
      if (kind === 0xff) {
        levels.delete(price);
      } else {
        if (kind !== 1) invalid();
        const bid = f64(),
          ask = f64();
        if (!Number.isFinite(bid + ask) || bid < 0 || ask < 0) invalid();
        levels.set(price, [price, bid, ask]);
      }
    }
    total += levels.size;
    if (total > MAX_LEVELS) invalid();
    frames.push({ t, levels: [...levels.values()].sort((a, b) => a[0] - b[0]) });
  }
  if (!count || pos !== raw.length) invalid();
  return frames;
}

// SQL-readable minute totals. A signed value eliminates the mostly empty
// second column. A two-sided price gets two entries, never a net quantity.
export function packLevels(prices, step) {
  if (!(step > 0 && Number.isFinite(step))) return null;
  const ticks = [],
    amounts = [];
  for (const [p, cell] of prices) {
    const tick = Math.round(p / step);
    if (tick <= 0 || tick > 2147483647 || tick * step !== p) return null;
    if (cell.bid) {
      ticks.push(tick);
      amounts.push(cell.bid);
    }
    if (cell.ask) {
      ticks.push(tick);
      amounts.push(-cell.ask);
    }
  }
  return { ticks, amounts };
}

// A legacy minute may contain prices that cannot be represented on one
// tick grid, e.g. after changing BIN_SIZE during a restart.
async function storeRows(client, e) {
  const bucket = new Date(e.bucketMs);
  const priceRows = [...e.prices].map(([price, cell]) => [
    e.symbol,
    e.exchange,
    bucket,
    price,
    cell.vol ?? cell.bid + cell.ask,
    cell.bid,
    cell.ask,
  ]);
  await client.query(
    `INSERT INTO "ObRollupBucket" ("symbol","exchange","bucket","snaps","midSum")
           VALUES ($1,$2,$3,$4,$5)
           ON CONFLICT ("symbol","exchange","bucket")
           DO UPDATE SET "snaps" = "ObRollupBucket"."snaps" + EXCLUDED."snaps",
                         "midSum" = "ObRollupBucket"."midSum" + EXCLUDED."midSum"`,
    [e.symbol, e.exchange, bucket, e.snaps, e.midSum],
  );
  await insertChunked(
    client,
    "ObSnapshotRollup",
    ["symbol", "exchange", "bucket", "price", "volSum", "bidSum", "askSum"],
    priceRows,
    `ON CONFLICT ("symbol","exchange","bucket","price")
           DO UPDATE SET "volSum" = "ObSnapshotRollup"."volSum" + EXCLUDED."volSum",
                         "bidSum" = "ObSnapshotRollup"."bidSum" + EXCLUDED."bidSum",
                         "askSum" = "ObSnapshotRollup"."askSum" + EXCLUDED."askSum"`,
  );
}

// Caller owns the transaction. A lost COMMIT response must not double volumes.
// A second process can legitimately finish the same minute after a restart.
export async function storeBook(client, entry, step) {
  const { symbol, exchange, bucketMs, frames, prices, snaps, midSum } = entry;
  if (!frames) return storeRows(client, entry);
  const block = (entry.block ??= encodeFrames(frames));
  const inserted = await client.query(
    `INSERT INTO "ObBookChunk"(symbol,exchange,t,"lastT",frames,levels,data)
     VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,
    [
      symbol,
      exchange,
      new Date(frames[0].t),
      new Date(frames.at(-1).t),
      frames.length,
      frames.reduce((n, f) => n + f.levels.length, 0),
      block,
    ],
  );
  if (!inserted.rowCount) return;
  const packed = packLevels(prices, step);
  if (!packed) return storeRows(client, entry);
  const saved = await client.query(
    `INSERT INTO "ObRollupBucket" AS b (symbol,exchange,bucket,snaps,"midSum","tickSize",ticks,amounts)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT (symbol,exchange,bucket) DO UPDATE SET
       snaps=b.snaps+EXCLUDED.snaps, "midSum"=b."midSum"+EXCLUDED."midSum",
       "tickSize"=EXCLUDED."tickSize",ticks=b.ticks||EXCLUDED.ticks,amounts=b.amounts||EXCLUDED.amounts
     WHERE b."tickSize" IS NULL OR b."tickSize"=EXCLUDED."tickSize"`,
    [symbol, exchange, new Date(bucketMs), snaps, midSum, step, packed.ticks, packed.amounts],
  );
  if (!saved.rowCount) await storeRows(client, entry);
}

// Bound the payload independently of the snapshot rate. The minute totals
// were committed atomically with every block and have their own retention.
export async function pruneBlocks(pool, days, maxBytes, now = new Date()) {
  if (Number.isFinite(days) && days > 0) {
    await pool.query('DELETE FROM "ObBookChunk" WHERE t < $1', [new Date(+now - days * 86_400_000)]);
  }
  const budget = Number.isSafeInteger(maxBytes) && maxBytes >= 0 ? maxBytes : 1024 ** 3;
  // Same-timestamp markets expire together. octet_length reads the stored
  // length without decompressing the bytea. Reuse this scan for /metrics.
  const { rows } = await pool.query(
    `WITH sizes AS MATERIALIZED (
       SELECT symbol,exchange,t,sum(octet_length(data)) OVER (ORDER BY t DESC) AS used
       FROM "ObBookChunk"
     ), removed AS (
       DELETE FROM "ObBookChunk" b USING sizes s
       WHERE $1::bigint>0 AND s.used>$1 AND (b.symbol,b.exchange,b.t)=(s.symbol,s.exchange,s.t)
     )
     SELECT coalesce(max(used) FILTER (WHERE $1=0 OR used<=$1),0)::float8 AS payload,
       (pg_total_relation_size('"ObBookChunk"')+pg_total_relation_size('"ObBookCheckpoint"')+
        pg_total_relation_size('"ObRollupBucket"')+pg_total_relation_size('"ObRollupBucketH"')+
        pg_total_relation_size('"ObRollupBucketD"')+pg_total_relation_size('"ObDepthMinute"')+
        pg_total_relation_size('"ObDepthHour"'))::float8 AS reserved FROM sizes`,
    [budget],
  );
  return { ...rows[0], budget, measuredAt: now.toISOString() };
}

// Skip the original preset only for feeds using compact storage.
export function bookThreshold(row, compact, fallback) {
  if (row?.collectAll || (compact && (!row || row.compactDefault))) return "all";
  const value = row ? Number(row.minCoins) : fallback;
  return Number.isFinite(value) ? value : null;
}

// A global expiry can shorten the minute window, but must never bypass
// the per-feed archive check. Non-positive settings disable that policy.
export function minuteRetentionDays(...settings) {
  const limits = settings.filter((value) => Number.isFinite(value) && value > 0);
  return limits.length ? Math.min(...limits) : 0;
}

// Compare each feed with its own archived snapshot count. A newer hour on
// another feed is no proof that a late minute in this hour was archived.
export function pruneMinutes(pool, cutoff) {
  return pool.query(
    `WITH totals AS (
       SELECT symbol,exchange,date_trunc('hour',bucket,'UTC') AS bucket,sum(snaps) AS n
       FROM "ObRollupBucket"
       WHERE bucket<date_trunc('hour',$1::timestamptz,'UTC') GROUP BY 1,2,3
     ), safe AS MATERIALIZED (
       SELECT symbol,exchange,bucket FROM totals t
       JOIN "ObRollupBucketH" h USING(symbol,exchange,bucket) WHERE h.snaps>=t.n
     ), removed AS (
       DELETE FROM "ObSnapshotRollup" r USING safe s
       WHERE r.symbol=s.symbol AND r.exchange=s.exchange
         AND r.bucket>=s.bucket AND r.bucket<s.bucket+interval '1 hour'
     )
     DELETE FROM "ObRollupBucket" r USING safe s
     WHERE r.symbol=s.symbol AND r.exchange=s.exchange
       AND r.bucket>=s.bucket AND r.bucket<s.bucket+interval '1 hour'`,
    [cutoff],
  );
}
