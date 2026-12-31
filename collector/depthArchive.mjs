// Compact only closed UTC hours. Re-read a small overlap after late flushes,
// and on startup pick up any unarchived history that is still in the DB.
const HOUR = 3600000;
const symbols = ["BTCUSDT", "ETHUSDT"];
let lastCompleted = 0;
export async function archiveDepth(pool, now = Date.now()) {
  const end = Math.floor((now - 5 * 60000) / HOUR) * HOUR;
  if (end === lastCompleted) return;
  for (const pair of symbols) {
    const start = lastCompleted
      ? lastCompleted - HOUR
      : +(
          await pool.query(
            `SELECT date_trunc('hour',min(bucket),'UTC') AS start FROM "ObDepthMinute"
       WHERE symbol=$1 AND exchange IN ('binance-futures','binance-spot')`,
            [pair],
          )
        ).rows[0].start;
    if (!start) continue;
    // Do not overwrite the first archived hour with the tail left by an older prune.
    for (let t = start; t < end; t += 24 * HOUR) {
      await pool.query(
        `INSERT INTO "ObDepthHour" AS old SELECT * FROM ob_depth_hours($1,$2,$3)
         ON CONFLICT(symbol,exchange,bucket) DO UPDATE SET
          samples=excluded.samples,latest=excluded.latest,
          o=excluded.o,h=excluded.h,l=excluded.l,c=excluded.c,
          sums=excluded.sums,counts=excluded.counts,
          buy=excluded.buy,sell=excluded.sell,trades=excluded.trades,delta=excluded.delta
         WHERE old.samples < excluded.samples`,
        [pair, new Date(t), new Date(Math.min(t + 24 * HOUR, end))],
      );
    }
  }
  lastCompleted = end;
}
