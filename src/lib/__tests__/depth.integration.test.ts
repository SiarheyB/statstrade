import { expect, it, vi } from "vitest";
import { prisma } from "@/lib/db";
import { readDepth, readProfile, createDepthReader } from "../depthData";
import { MINUTE, calculatePanel, compactUpdate, type Reading } from "../depth";

const t = Date.UTC(2026, 1, 10, 1);

it.each([["5m",5],["15m",15],["1h",60]] as const)(
  "uses the 80%% minute rule separately by side and width for %s without averaging incomplete levels into confirmed depth",
  async (interval, minutes) => {
    await prisma.$transaction(async tx => {
      for (const table of ["ObDepthMinute", "ObTradeRollup", "ObCandle"])
        await tx.$executeRawUnsafe(`CREATE TEMP TABLE "${table}" (LIKE public."${table}") ON COMMIT DROP`);
      const need = minutes * 4 / 5;
      await tx.$executeRaw`INSERT INTO "ObDepthMinute" (symbol,exchange,bucket,levels,mask,epoch,o,h,l,c)
        SELECT 'BTCUSDT','binance-futures',${new Date(t)}::timestamptz+i*interval '1 minute',
          array_fill((CASE WHEN i<${need} THEN 10 ELSE 990 END)::real,ARRAY[14]) ||
          array_fill((CASE WHEN i<${need} THEN 5 ELSE -1 END)::real,ARRAY[7]) ||
          array_fill((CASE WHEN i<${need-1} THEN 6 ELSE -1 END)::real,ARRAY[7]),
          (CASE WHEN i<${need} THEN 1 ELSE 0 END) + (CASE WHEN i<${need-1} THEN 128 ELSE 0 END),
          42,99,102,98,100 FROM generate_series(0,${minutes-1}::int) i`;
      const read = async () => (await readDepth("BTCUSDT", interval, t, t+(minutes-1)*MINUTE, tx))[0];
      const bar = await read();
      expect(bar.mask).toBe(1);
      expect(bar.levels?.[0]).toBe(10);
      expect(bar.innerLevels?.[1]).toBe(5);
      expect(bar.innerLevels?.[7]).toBe(-1);
      expect(bar.observedMask).toBe(0);
      await tx.$executeRaw`DELETE FROM "ObDepthMinute" WHERE bucket=${new Date(t)}`;
      expect((await read()).mask).toBe(0);
    });
  },
);

it("keeps a distinct series of observed limit volumes in old 14-level rows, excluding mixed minutes and holes", async () => {
  await prisma.$transaction(async tx => {
    for (const table of ["ObDepthMinute", "ObTradeRollup", "ObCandle"])
      await tx.$executeRawUnsafe(`CREATE TEMP TABLE "${table}" (LIKE public."${table}") ON COMMIT DROP`);
    await tx.$executeRaw`INSERT INTO "ObDepthMinute" (symbol,exchange,bucket,levels,mask,epoch,o,h,l,c)
      SELECT 'BTCUSDT','binance-futures',${new Date(t)}::timestamptz+i*interval '1 minute',
        array_fill((CASE WHEN i>=150 THEN 104 ELSE 99+2*(i/5%2) END)::real,ARRAY[14]),
        CASE WHEN i%5=0 THEN 7 ELSE 3 END, 42,99,102,98,100 FROM generate_series(0,154) i`;
    const end = t+154*MINUTE;
    const load = async () => {
      const rows = await readDepth("BTCUSDT", "5m", t, end, tx);
      return calculatePanel(rows, "binance-futures", "5m", end).at(-1)!;
    };
    const bar = await load();
    expect(bar.z?.[0]).toBe(4);
    expect(bar.z?.[3]).toBeNull();
    expect(bar.observed?.[3]).toBe(4);
    expect(bar.observed?.[2]).toBeUndefined();
    await tx.$executeRaw`DELETE FROM "ObDepthMinute" WHERE bucket=${new Date(end-MINUTE)}`;
    const gap = await load();
    expect(gap.observed).toBeUndefined();
    expect(gap.z?.[0]).toBe(4);
  });
});

it("keeps depth and trade delta available across the coverage migration", async () => {
  await prisma.$transaction(async (tx) => {
    // Reproduce the schema used by a collector that has not received the coverage migration yet.
    await tx.$executeRaw`CREATE TEMP TABLE "ObDepthMinute" ON COMMIT DROP AS
      SELECT symbol,exchange,bucket,levels,mask,epoch,o,h,l,c,"tradeCount","tradeDelta"
      FROM public."ObDepthMinute" WITH NO DATA`;
    await tx.$executeRaw`CREATE TEMP TABLE "ObTradeRollup" (LIKE public."ObTradeRollup") ON COMMIT DROP`;
    await tx.$executeRaw`CREATE TEMP TABLE "ObCandle" (LIKE public."ObCandle") ON COMMIT DROP`;
    await tx.$executeRaw`INSERT INTO "ObDepthMinute" VALUES
      ('BTCUSDT','binance-futures','2026-02-10 01:00Z',array_fill(150::real,ARRAY[14]),16383,10,98,102,97,99,4,-2)`;
    await tx.$executeRaw`INSERT INTO "ObTradeRollup" VALUES
      ('BTCUSDT','binance-futures','2026-02-10 01:00Z',2,5,4)`;
    const load = createDepthReader(
      (symbol, interval, from, minute) => readDepth(symbol, interval, from, minute, tx),
      async () => [],
    );
    const before = await load("BTCUSDT", "5m", t);
    expect(before.panels[0].coverage).toBeUndefined();
    expect(before.panels[0].bars.at(-1)).toMatchObject({
      levels: Array(14).fill(150), mask: 16383, flow: [2, 5, 4], tradeDelta: -2,
    });

    await tx.$executeRaw`ALTER TABLE pg_temp."ObDepthMinute"
      ADD COLUMN "bidDepthBps" SMALLINT, ADD COLUMN "askDepthBps" SMALLINT`;
    await tx.$executeRaw`INSERT INTO "ObDepthMinute" VALUES
      ('BTCUSDT','binance-futures','2026-02-10 01:01Z',array_fill(250::real,ARRAY[14]),16383,10,99,102,97,101,0,0,18,24)`;
    const after = await load("BTCUSDT", "5m", t + MINUTE);
    expect(after.panels[0].coverage).toEqual([18, 24]);
    expect(after.panels[0].bars.at(-1)?.levels?.[0]).toBe(200);
  });
});

it("SQL averages USDT without filling gaps, isolates venues, uses candles, retains delta and signs", async () => {
  await prisma.$transaction(async (tx) => {
    for (const table of ["ObDepthMinute", "ObTradeRollup", "ObFootprintRollup", "ObCandle"])
      await tx.$executeRawUnsafe(
        `CREATE TEMP TABLE "${table}" (LIKE public."${table}" INCLUDING ALL) ON COMMIT DROP`,
      );
    await tx.$executeRaw`INSERT INTO "ObDepthMinute"
      SELECT 'BTCUSDT','binance-spot', '2026-02-10 01:00Z'::timestamptz+i*interval '1 minute',
        array_fill((100+i)::real,ARRAY[14]),16383, 10, 98,102,97,99 FROM generate_series(0,5) i`;
    await tx.$executeRaw`INSERT INTO "ObTradeRollup" VALUES
      ('BTCUSDT','binance-spot','2026-02-10 01:00Z', 5,2,8),
      ('BTCUSDT','binance-spot','2026-02-10 01:01Z', 2,1,4),
      ('BTCUSDT','binance-futures','2026-02-10 01:02Z', 40,50,5),
      ('ETHUSDT','binance-spot','2026-02-10 01:00Z', 200,100,10)`;
    await tx.$executeRaw`INSERT INTO "ObCandle" (symbol,exchange,interval,t,o,h,l,c,v) VALUES
      ('BTCUSDT','binance-spot','5m','2026-02-10 01:00Z', 99,104,96,101,12)`;
    await tx.$executeRaw`INSERT INTO "ObFootprintRollup" VALUES
      ('BTCUSDT','binance-spot','2026-02-10 01:00Z',100,2,8),
      ('BTCUSDT','binance-futures','2026-02-10 01:00Z',100,1,0)`;
    const rows = await readDepth("BTCUSDT", "5m", t, t + 4 * MINUTE, tx);
    expect(rows).toHaveLength(2);
    const last = calculatePanel(rows, "binance-spot", "5m", t + 4 * MINUTE).at(-1)!;
    expect(last.price).toEqual([99, 104, 96, 101]);
    expect(last.flow).toEqual([7, 3, 12]);
    expect(last.tradeDelta).toBeNull();
    await tx.$executeRaw`UPDATE "ObDepthMinute" SET "bidDepthBps"=26, "askDepthBps"=32
      WHERE bucket='2026-02-10 01:04Z'`;
    const load = createDepthReader((...args) => readDepth(args[0], args[1], args[2], args[3], tx), async () => []);
    const frame = await load("BTCUSDT", "5m", t + 4 * MINUTE);
    expect(frame.panels[0].coverage).toBeUndefined();
    expect(frame.panels[1].coverage).toEqual([26, 32]);
    const next = await load("BTCUSDT", "5m", t + 5 * MINUTE);
    expect(next.panels[1].coverage).toBeUndefined();
    await tx.$executeRaw`UPDATE "ObDepthMinute" SET "tradeCount"=2,"tradeDelta"=-2`;
    const missing = await readDepth("BTCUSDT", "5m", t, t + 4 * MINUTE, tx);
    expect(calculatePanel(missing, "binance-spot", "5m", t + 4 * MINUTE).at(-1)?.tradeDelta).toBeNull();
    await tx.$executeRaw`UPDATE "ObDepthMinute" SET "tradeCount"=4,"tradeDelta"=2 WHERE bucket='2026-02-10 01:01Z'`;
    const match = await readDepth("BTCUSDT", "5m", t, t + 4 * MINUTE, tx);
    expect(calculatePanel(match, "binance-spot", "5m", t + 4 * MINUTE).at(-1)?.tradeDelta).toBe(-6);
    expect(last.levels?.[0]).toBe(102);
    const profile = await readProfile("BTCUSDT", "5m", t, t + 5 * MINUTE, tx);
    expect(profile).toContainEqual({ exchange: "binance-spot", price: 100, delta: -6 });
    await tx.$executeRaw`UPDATE "ObDepthMinute" SET epoch=12 WHERE bucket='2026-02-10 01:02Z'`;
    const mixed = await readDepth("BTCUSDT", "5m", t, t + 4 * MINUTE, tx);
    expect(calculatePanel(mixed, "binance-spot", "5m", t + 4 * MINUTE).at(-1)?.levels).toBeNull();
    const minute = await readDepth("BTCUSDT", "1m", t, t, tx);
    expect(minute[0].c).toBe(99);
  });
});
it("bounds warm reads and reuses the 5m profile", async () => {
  const read = vi.fn(async () => []),
    profile = vi.fn(async () => []);
  const load = createDepthReader(read, profile);
  await load("BTCUSDT", "1m", t);
  await load("BTCUSDT", "1m", t + MINUTE);
  expect(read).toHaveBeenLastCalledWith("BTCUSDT", "1m", t - 3 * MINUTE, t + MINUTE);
  expect(profile).toHaveBeenCalledTimes(1);
  await load("ETHUSDT", "1m", t + MINUTE);
  expect(profile).toHaveBeenCalledTimes(2);
});
it("recovers both charts and profile after history arrives in a previously empty market", async () => {
  const past: Reading[] = Array.from({ length: 31 }, (_, i) => ({
    t: new Date(t + (i - 29) * MINUTE),
    exchange: "binance-spot",
    o: 99,
    h: 101,
    l: 98,
    c: 100,
    levels: Array(14).fill(i + 1),
    mask: 16383,
    epoch: 1,
    samples: 1,
    buy: 3,
    sell: 1,
    trades: 4,
  }));
  let ready = false;
  const read = vi.fn(async (_symbol: string, _tf: string, start: number, end: number) =>
    ready ? past.filter((r) => +r.t >= start && +r.t <= end) : [],
  );
  const profile = vi.fn(async () => (ready ? [{ exchange: "binance-spot", price: 99, delta: 3 }] : []));
  const load = createDepthReader(read, profile);
  await load("ETHUSDT", "1m", t);
  ready = true;
  const result = compactUpdate(await load("ETHUSDT", "1m", t + MINUTE), t);
  expect(result.panels[1].bars.at(-1)?.history).toBe(30);
  expect(result.panels[1].bars).toHaveLength(120);
  expect(result.panels[1].profile).toEqual([[99, 3]]);
  const next = await load("ETHUSDT", "1m", t + 2 * MINUTE);
  expect(compactUpdate(next, t).panels[1].bars).toHaveLength(120);
  expect(compactUpdate(next, t + MINUTE).panels[1].bars.length).toBeLessThan(8);
  expect(read).toHaveBeenLastCalledWith("ETHUSDT", "1m", t - 2 * MINUTE, t + 2 * MINUTE);
});
