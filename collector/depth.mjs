import { flushOne, insertChunked } from "./flush.mjs";

// Outer edges in basis points. The first seven slots are bids, the next seven asks.
const edges = [10, 25, 50, 100, 300, 500, 800];
// Midpoints rounded down to whole basis points. The inner section has
// its own baseline and only ever substitutes for an unavailable full band.
const inner = [5,17,37,75,200,400,650];
const symbols = ["BTCUSDT", "ETHUSDT"];
const exchanges = ["binance-futures", "binance-spot"];
const columns = [
  "symbol",
  "exchange",
  "bucket",
  "levels",
  "mask",
  "epoch",
  "o",
  "h",
  "l",
  "c",
  "tradeCount",
  "tradeDelta",
  "bidDepthBps",
  "askDepthBps",
];

export function createDepth(pool, snapshotMs, archiveReady = () => true) {
  const minutes = new Map();
  const minimum = Math.max(1, Math.ceil((0.8 * 60000) / snapshotMs));
  function start({ symbol, exchange, book }, now, bid, ask) {
    if (
      !symbols.includes(symbol) ||
      !exchanges.includes(exchange) ||
      !book.synced ||
      !book.updatedAt ||
      now - book.updatedAt > 10000 ||
      !(bid > 0 && ask > bid && Number.isFinite(ask))
    )
      return;
    const bucket = Math.floor(now / 60000) * 60000;
    let group = minutes.get(bucket);
    if (!group) {
      group = { markets: new Map() };
      minutes.set(bucket, group);
    }
    const mid = (bid + ask) / 2;
    book.maintainDepth?.(mid);
    const key = symbol + exchange;
    let row = group.markets.get(key);
    if (!row) {
      row = {
        symbol,
        exchange,
        epoch: book.epoch,
        o: mid,
        h: mid,
        l: mid,
        c: mid,
        n: 0,
        mask: 16383,
        bidDepthBps: 800,
        askDepthBps: 800,
        totals: new Float64Array(28),
        seen: new Uint32Array(14),
      };
      group.markets.set(key, row);
    }
    if (row.epoch !== book.epoch) {
      row.broken = true;
      return;
    }
    row.c = mid;
    row.h = Math.max(mid, row.h);
    row.l = Math.min(mid, row.l);
    const volumes = new Float64Array(28);
    const scale = 10000 / mid;
    // Called in the existing binning pass. Avoid a second walk over the book.
    function add(i, distance, price, qty) {
      if (distance > 800.00000001 || distance < 0) return;
      const d = distance - 1e-8;
      const j = d <= 50 ? (d <= 10 ? 0 : d <= 25 ? 1 : 2) : d <= 300 ? (d <= 100 ? 3 : 4) : d <= 500 ? 5 : 6;
      volumes[i + j] += price * qty;
      if (d <= inner[j]) volumes[14 + i + j] += price * qty;
    }
    return {
      bid: (p, q) => add(0, (mid - p) * scale, p, q),
      ask: (p, q) => add(7, (p - mid) * scale, p, q),
      finish() {
        row.n++;
        const coverage = [(mid - book.bidFloor) * scale, (book.askCeiling - mid) * scale];
        // Guaranteed depth over the whole minute, rounded down, capped at our last band.
        row.bidDepthBps = Math.min(row.bidDepthBps, Math.max(0, Math.floor(coverage[0] + 1e-8)));
        row.askDepthBps = Math.min(row.askDepthBps, Math.max(0, Math.floor(coverage[1] + 1e-8)));
        for (let i = 0; i < 14; i++) {
          const complete = coverage[i < 7 ? 0 : 1] + 1e-8 >= edges[i % 7];
          row.totals[14+i] += volumes[14+i];
          if (!complete) row.mask &= ~(1 << i);
          if (complete || volumes[i] > 0) {
            row.seen[i]++;
            row.totals[i] += volumes[i];
          }
        }
      },
    };
  }
  function trades({ symbol, exchange }, now, count, delta) {
    const group = minutes.get(Math.floor(now / 60000) * 60000);
    const row = group?.markets.get(symbol + exchange);
    if (!row || group.writing) return;
    row.tradeCount = (row.tradeCount ?? 0) + count;
    row.tradeDelta = (row.tradeDelta ?? 0) + delta;
  }
  async function flush(current) {
    for (const [bucket, group] of minutes) {
      if (bucket >= current || group.writing) continue;
      group.writing = true;
      const rows = [];
      for (const r of group.markets.values()) {
        if (r.broken || r.n < minimum) continue;
        const levels = Array.from(r.totals.subarray(0,14), (v, i) => (r.seen[i] === r.n ? v / r.n : -1));
        if (archiveReady()) {
          for (let i=0; i<14; i++) {
            const coverage = i < 7 ? r.bidDepthBps : r.askDepthBps;
            levels.push(coverage >= inner[i%7] ? r.totals[14+i]/r.n : -1);
          }
        }
        rows.push([
          r.symbol,
          r.exchange,
          new Date(bucket),
          levels,
          r.mask,
          r.epoch,
          r.o,
          r.h,
          r.l,
          r.c,
          r.tradeCount ?? null,
          r.tradeDelta ?? null,
          r.bidDepthBps,
          r.askDepthBps,
        ]);
      }
      await flushOne(minutes, bucket, group, "depth", async () => {
        try {
          await insertChunked(pool, "ObDepthMinute", columns, rows, "ON CONFLICT DO NOTHING");
        } catch (error) {
          // Watchtower may restart this container before the app applies the migration.
          if (error.code !== "42703") throw error;
          await insertChunked(pool, "ObDepthMinute", columns.slice(0, -2),
            rows.map(row => { const legacy = row.slice(0,-2); legacy[3]=legacy[3].slice(0,14); return legacy; }), "ON CONFLICT DO NOTHING");
        }
      });
      group.writing = false;
    }
  }
  function prune() {
    if (!archiveReady()) return;
    return pool.query(
      `WITH old AS (
         SELECT symbol,exchange,date_trunc('hour',bucket,'UTC') AS bucket,
            count(*) AS samples,max(bucket) AS latest
         FROM "ObDepthMinute"
         WHERE symbol = ANY($1::text[]) AND exchange = ANY($2::text[])
           AND bucket < date_trunc('hour',NOW(),'UTC') - INTERVAL '10 days'
         GROUP BY 1,2,3
       )
       DELETE FROM "ObDepthMinute" m
       USING old o JOIN "ObDepthHour" h USING(symbol,exchange,bucket)
       WHERE h.samples>=o.samples AND h.latest>=o.latest
         AND m.symbol=o.symbol AND m.exchange=o.exchange
         AND m.bucket>=o.bucket AND m.bucket<o.bucket+interval '1 hour'`,
      [symbols, exchanges],
    );
  }
  return { start, trades, flush, prune };
}
