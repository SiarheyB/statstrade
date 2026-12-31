import { expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { computeOrderflow } from "@/lib/orderflow";
import { rollupRange } from "../cascade.mjs";
import { storeBook, pruneBlocks, pruneMinutes } from "../bookBlocks.mjs";

const date = new Date("2026-03-01T10:00:00Z");
const end = new Date(+date + 3600000);
it("merges old and new minute fragments once, archives both sides and skips unchanged hours and days", async () => {
  await prisma.$transaction(async (tx) => {
    const pool = {
      async query(sql, args) {
        if (sql.includes("AS payload")) return { rows: await tx.$queryRawUnsafe(sql, ...args) };
        return { rowCount: await tx.$executeRawUnsafe(sql, ...args) };
      },
    };
    for (const table of [
      "ObBookChunk",
      "ObRollupBucket",
      "ObRollupBucketH",
      "ObRollupBucketD",
      "ObSnapshotRollup",
      "ObSnapshotRollupH",
      "ObSnapshotRollupD",
    ])
      await tx.$executeRawUnsafe(
        `CREATE TEMP TABLE "${table}" (LIKE public."${table}" INCLUDING ALL) ON COMMIT DROP`,
      );
    for (const name of ["ObMinuteLevels", "ObHourLevels", "ObDayLevels"]) {
      const [{ sql }] =
        await tx.$queryRaw`SELECT pg_get_viewdef(to_regclass(${'public."' + name + '"'})) AS sql`;
      await tx.$executeRawUnsafe(`CREATE TEMP VIEW "${name}" AS ${sql.replaceAll("public.", "")}`);
    }
    await tx.$executeRaw`INSERT INTO "ObRollupBucket"(symbol,exchange,bucket,snaps,"midSum")
      VALUES('BTCUSDT','binance-spot',${date},1,50000)`;
    await tx.$executeRaw`INSERT INTO "ObSnapshotRollup"(symbol,exchange,bucket,price,"volSum","bidSum","askSum")
      VALUES('BTCUSDT','binance-spot',${date},50000,1,1,0)`;
    const fragment = {
      symbol: "BTCUSDT",
      exchange: "binance-spot",
      bucketMs: +date,
      snaps: 1,
      midSum: 50000,
      frames: [{ t: +date + 1000, levels: [[50000, 2, 3]] }],
      prices: new Map([[50000, { bid: 2, ask: 3 }]]),
    };
    await storeBook(pool, fragment, 25);
    await storeBook(pool, fragment, 25);
    const hour = () =>
      rollupRange(
        pool,
        "ObMinuteLevels",
        "ObSnapshotRollupH",
        "ObRollupBucket",
        "ObRollupBucketH",
        "hour",
        date,
        end,
      );
    const day = () =>
      rollupRange(
        pool,
        "ObHourLevels",
        "ObSnapshotRollupD",
        "ObRollupBucketH",
        "ObRollupBucketD",
        "day",
        date,
        end,
      );
    expect(await hour()).toBe(1);
    expect(await day()).toBe(1);
    expect(await hour()).toBe(0);
    expect(await day()).toBe(0);
    expect(await tx.$queryRaw`SELECT "volSum","bidSum","askSum" FROM "ObDayLevels"`).toEqual([
      { volSum: 6, bidSum: 3, askSum: 3 },
    ]);
    expect(await tx.$queryRaw`SELECT snaps FROM "ObRollupBucketD"`).toEqual([{ snaps: 2 }]);
    await storeBook(
      pool,
      { ...fragment, block: undefined, frames: [{ ...fragment.frames[0], t: +date + 3000 }] },
      25,
    );
    expect(await hour()).toBe(1);
    expect(await day()).toBe(1);
    expect(await tx.$queryRaw`SELECT "volSum","bidSum","askSum" FROM "ObDayLevels"`).toEqual([
      { volSum: 11, bidSum: 5, askSum: 6 },
    ]);
    // A restart left two raw fragments. Evicting the oldest by budget must
    // preserve their aggregate. A late third fragment must prevent expiry.
    const [{ size }] =
      await tx.$queryRaw`SELECT octet_length(data) AS size FROM "ObBookChunk" ORDER BY t DESC LIMIT 1`;
    const usage = await pruneBlocks(pool, 3, size, end);
    expect(usage).toMatchObject({ payload: size, budget: size });
    expect(usage.reserved).toBeGreaterThan(size);
    expect(await tx.$queryRaw`SELECT t FROM "ObBookChunk"`).toEqual([{ t: new Date(+date + 3000) }]);
    await storeBook(
      pool,
      { ...fragment, block: undefined, frames: [{ ...fragment.frames[0], t: +date + 4000 }] },
      25,
    );
    await pruneMinutes(pool, end);
    expect(await tx.$queryRaw`SELECT snaps FROM "ObRollupBucket"`).toEqual([{ snaps: 4 }]);
    expect(await hour()).toBe(1);
    // Exactly on the boundary, the restart fragment shares the last
    // display column with the previous minute. Normalize the pair once.
    await storeBook(
      pool,
      {
        ...fragment,
        block: undefined,
        bucketMs: +date + 60000,
        frames: [{ ...fragment.frames[0], t: +date + 60000 }],
      },
      25,
    );
    for (const table of ["ObSnapshot", "ObLatestBook"])
      await tx.$executeRawUnsafe(`CREATE TEMP TABLE "${table}" (LIKE public."${table}") ON COMMIT DROP`);
    // A cold 1m map has only two minutes of data. Midnight predates
    // the window and cannot be used to claim a whole day of history.
    const cold = await computeOrderflow(
      "BTCUSDT",
      "binance-spot",
      +date - 238 * 60000,
      +date + 120000,
      {},
      tx,
    );
    expect(cold?.maxVal).toBeCloseTo(5);
    expect(cold?.grid.filter((column) => column.some(Boolean))).toHaveLength(2);
    const map = await computeOrderflow(
      "BTCUSDT",
      "binance-spot",
      +date - 3600000,
      +date + 60000,
      { level: "minute", cols: 2 },
      tx,
    );
    expect(map?.maxVal).toBeCloseTo((16 + 5) / 5);
    expect(await hour()).toBe(1);
    await pruneMinutes(pool, end);
    expect(await tx.$queryRaw`SELECT snaps FROM "ObRollupBucket"`).toEqual([]);
    expect(await tx.$queryRaw`SELECT price FROM "ObSnapshotRollup"`).toEqual([]);
    expect(await tx.$queryRaw`SELECT "volSum" FROM "ObHourLevels"`).toEqual([{ volSum: 21 }]);
    // A restart with a new price step cannot reinterpret previously saved ticks.
    const changed = {
      ...fragment,
      block: undefined,
      bucketMs: +end,
      frames: [{ ...fragment.frames[0], t: +end }],
    };
    await storeBook(pool, changed, 25);
    const second = { ...changed, block: undefined, frames: [{ ...fragment.frames[0], t: +end + 500 }] };
    await storeBook(pool, second, 10);
    await storeBook(pool, second, 10);
    expect(
      await tx.$queryRaw`SELECT price,sum("volSum") AS amount FROM "ObMinuteLevels" GROUP BY price`,
    ).toEqual([{ price: 50000, amount: 10 }]);
    for (const name of ["ObMinuteLevels", "ObHourLevels", "ObDayLevels"])
      await tx.$executeRawUnsafe(`DROP VIEW pg_temp."${name}"`);
  });
});
