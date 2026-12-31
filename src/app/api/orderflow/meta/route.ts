import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getAuthUser, unauthorized, serverError } from "@/lib/api";
import { orderflowAccessError, orderflowIndicators } from "@/lib/orderflowAccess";

export const maxDuration = 15;

// Доступные символы/биржи — из реально собранных collector-ом данных, чтобы
// селекторы на фронте соответствовали тому, что есть в БД.
export async function GET() {
  const user = await getAuthUser();
  if (!user) return unauthorized();
  const denied = await orderflowAccessError();
  if (denied) return denied;
  try {
    // ВАЖНО: distinct берём из маленькой rollup-таблицы (одна строка на
    // symbol×exchange×минута), а НЕ из сырого ObSnapshot (~десятки млн строк) —
    // Prisma-distinct без orderBy тянул бы строки в Node и падал по памяти (502).
    // DISTINCT по ведущим колонкам PK (symbol,exchange,bucket) идёт по индексу.
    const [rows, cfg, indicators] = await Promise.all([
      prisma.$queryRaw<{ symbol: string; exchange: string }[]>`
        SELECT DISTINCT symbol, exchange FROM "ObRollupBucket"
      `,
      prisma.collectorConfig.findMany({ select: { symbol: true, market: true, minCoins: true, collectAll: true, compactDefault: true } }),
      orderflowIndicators(),
    ]);
    const symbols = Array.from(new Set(rows.map((r) => r.symbol))).sort();
    const exchanges = Array.from(new Set(rows.map((r) => r.exchange))).sort();
    // Пороги «только крупные лимитки» по символу и рынку (ключ "SYMBOL|market")
    // — для подписи под фильтром на карте. 0 = режим «отбирать всё» (подпись
    // о пороге не показывается).
    const minCoins: Record<string, number> = {};
    for (const c of cfg) {
      minCoins[`${c.symbol}|${c.market}`] = c.collectAll ? 0 : c.minCoins;
      if (c.compactDefault && process.env.OB_COMPACT !== "false") {
        minCoins[`${c.symbol}|binance-${c.market}`] = 0;
      }
    }
    return NextResponse.json({ symbols, exchanges, minCoins, indicators });
  } catch (err) {
    return serverError((err as Error).message);
  }
}
