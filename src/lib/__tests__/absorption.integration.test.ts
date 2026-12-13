import { expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { computeAbsorption } from "@/lib/orderflow";

it("maps hourly footprint volumes to candle openings in PostgreSQL even with a missing bar", async () => {
  const symbol = "TEST" + crypto.randomUUID().replaceAll("-", "").slice(0, 10);
  const exchange = "test";
  const step = 3600000;
  const start = Date.UTC(2026, 0, 1);
  const rows = Array.from({ length: 25 }, (_, i) => i).filter((i) => i !== 13);
  try {
    await prisma.obCandle.createMany({
      data: rows.map((i) => ({
        symbol,
        exchange,
        interval: "1h",
        t: new Date(start + i * step),
        o: 100,
        h: 101,
        l: 99,
        c: 100,
      })),
    });
    await prisma.obFootprintRollupH.createMany({
      data: rows.map((i) => ({
        symbol,
        exchange,
        bucket: new Date(start + i * step),
        price: 100,
        buyVol: i >= 23 ? 1000 : 100,
        sellVol: i >= 23 ? 1000 : 100,
      })),
    });
    const result = await computeAbsorption(
      symbol,
      exchange,
      "1h",
      start - 60000,
      start + 25 * step,
    );
    expect(result?.signals).toHaveLength(1);
    expect(result?.signals[0]).toMatchObject({
      t: start + 23 * step,
      duration: 2,
      volume: 4000,
    });
  } finally {
    await prisma.obFootprintRollupH.deleteMany({ where: { symbol, exchange } });
    await prisma.obCandle.deleteMany({ where: { symbol, exchange } });
  }
});
