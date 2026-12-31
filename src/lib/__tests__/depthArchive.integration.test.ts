import { expect, it } from "vitest";
import { prisma } from "../db";
import { calculatePanel, MINUTE } from "../depth";
import { readDepth } from "../depthData";

it("keeps month-spanning UTC weeks, re-synced feeds and separate counted bands after minute expiry", async () => {
  await prisma.$transaction(async (tx) => {
    const monday = Date.UTC(2026, 1, 2);
    for (const table of ["ObDepthMinute", "ObDepthHour", "ObCandle", "ObTradeRollup"])
      await tx.$executeRawUnsafe(
        `CREATE TEMP TABLE "${table}" (LIKE public."${table}" INCLUDING ALL) ON COMMIT DROP`,
      );
    await tx.$executeRaw`INSERT INTO "ObDepthMinute"(symbol,exchange,bucket,levels,mask,epoch,o,h,l,c)
      SELECT 'BTCUSDT','binance-futures',${new Date(monday)}::timestamptz+i*interval '1 minute',
        array_fill((CASE WHEN i<60 THEN 10 ELSE 30 END)::real,ARRAY[14]),
        CASE WHEN i<12 THEN 1 ELSE 3 END,1+i/60,11,14,9,13 FROM generate_series(0,239) i`;
    await tx.$executeRaw`INSERT INTO "ObDepthHour" SELECT * FROM ob_depth_hours('BTCUSDT',${new Date(monday)},${new Date(monday + 180 * MINUTE)})`;
    await tx.$executeRaw`DELETE FROM "ObDepthMinute" WHERE bucket < ${new Date(monday + 180 * MINUTE)}`;
    const last = monday + 239 * MINUTE;
    const rows = await readDepth("BTCUSDT", "4h", monday, last, tx);
    const bar = calculatePanel(rows, "binance-futures", "4h", last).at(-1)!;
    expect(rows[0]?.samples).toBe(240);
    expect(bar.levels?.[0]).toBe(25);
    expect(bar.levels?.[1]).toBeCloseTo((48 * 10 + 180 * 30) / 228);
    expect(bar.mask).toBe(3);
    const week = await readDepth("BTCUSDT", "1w", monday, last, tx);
    expect(+week[0].t).toBe(monday);
    expect(week[0].samples).toBe(240);
    const tooSparse = calculatePanel(week, "binance-futures", "1w", monday + 10079 * MINUTE).at(-1)!;
    expect(tooSparse.z).toBeNull();
    expect(tooSparse.mask).toBe(0);
  });
});
