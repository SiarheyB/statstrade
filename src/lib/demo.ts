import { prisma } from "./db";
import { DEMO_TRADE_ID_PREFIX } from "./analytics/demoCandles";
import { reconstructTrades } from "./analytics/positions";
import { rebuildAccountTrades } from "./analytics/materialize";
import type { FillInput } from "./analytics/types";
import {
  parseOptions,
  DEFAULT_ENTRY_POINTS,
  DEFAULT_ENTRY_TYPES,
  DEFAULT_MISTAKES,
  DEFAULT_PATTERNS,
} from "./annotations";

// Generates realistic synthetic fills so the whole analytics + UI pipeline can
// be exercised without connecting a real exchange account.

type DemoSymbol = {
  base: string;
  quote: string;
  price: number;
  vol: number; // typical per-trade price move (fraction)
  market: "spot" | "swap";
};

const SYMBOLS: DemoSymbol[] = [
  { base: "BTC", quote: "USDT", price: 64000, vol: 0.04, market: "swap" },
  { base: "ETH", quote: "USDT", price: 3100, vol: 0.05, market: "swap" },
  { base: "SOL", quote: "USDT", price: 150, vol: 0.08, market: "swap" },
  { base: "BNB", quote: "USDT", price: 580, vol: 0.04, market: "spot" },
  { base: "XRP", quote: "USDT", price: 0.52, vol: 0.06, market: "spot" },
  { base: "DOGE", quote: "USDT", price: 0.14, vol: 0.09, market: "swap" },
  { base: "LINK", quote: "USDT", price: 14, vol: 0.07, market: "spot" },
];

const FEE_RATE = 0.0005; // 0.05% taker

// Депозит, который проставляется демо-счёту без собственного баланса.
export const DEMO_BALANCE = 10000;

function randn(): number {
  // Box-Muller
  let u = 0;
  let v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

type DemoFillRow = {
  accountId: string;
  exchange: string;
  tradeId: string;
  orderId: string | null;
  symbol: string;
  base: string;
  quote: string;
  market: string;
  side: string;
  price: number;
  amount: number;
  cost: number;
  fee: number;
  feeCurrency: string;
  realizedPnl: number | null;
  takerOrMaker: string;
  timestamp: Date;
};

export function generateDemoFills(
  accountId: string,
  exchange: string,
  tradeCount = 140,
  lookbackDays = 180,
): DemoFillRow[] {
  const rows: DemoFillRow[] = [];
  const now = Date.now();
  let counter = 0;

  for (let i = 0; i < tradeCount; i++) {
    const sym = pick(SYMBOLS);
    const symbol = sym.market === "swap" ? `${sym.base}/${sym.quote}:${sym.quote}` : `${sym.base}/${sym.quote}`;
    const isLong = Math.random() < 0.6;

    // ~56% winners with a slight positive expectancy
    const isWin = Math.random() < 0.56;
    const moveMag = Math.abs(randn()) * sym.vol;
    const favorable = isWin ? moveMag : -moveMag * 0.85;

    const entryPrice = sym.price * (1 + randn() * 0.1);
    const dir = isLong ? 1 : -1;
    const exitPrice = entryPrice * (1 + dir * favorable);

    // position sized to ~ $200-$2500 notional
    const notional = 200 + Math.random() * 2300;
    const amount = notional / entryPrice;

    const holdMs = (5 + Math.random() * 60 * 24) * 60 * 1000; // 5 min .. 60h
    const exitTime = new Date(now - Math.random() * Math.max(0, lookbackDays * 86_400_000 - holdMs));
    const entryTime = new Date(exitTime.getTime() - holdMs);

    const entryCost = entryPrice * amount;
    const exitCost = exitPrice * amount;

    const entrySide = isLong ? "buy" : "sell";
    const exitSide = isLong ? "sell" : "buy";

    rows.push({
      accountId,
      exchange,
      tradeId: `${DEMO_TRADE_ID_PREFIX}${i}-open-${counter++}`,
      orderId: `demo-o-${i}-open`,
      symbol,
      base: sym.base,
      quote: sym.quote,
      market: sym.market,
      side: entrySide,
      price: entryPrice,
      amount,
      cost: entryCost,
      fee: entryCost * FEE_RATE,
      feeCurrency: sym.quote,
      realizedPnl: null,
      takerOrMaker: "taker",
      timestamp: entryTime,
    });

    const grossPnl = dir * (exitPrice - entryPrice) * amount;
    rows.push({
      accountId,
      exchange,
      tradeId: `${DEMO_TRADE_ID_PREFIX}${i}-close-${counter++}`,
      orderId: `demo-o-${i}-close`,
      symbol,
      base: sym.base,
      quote: sym.quote,
      market: sym.market,
      side: exitSide,
      price: exitPrice,
      amount,
      cost: exitCost,
      fee: exitCost * FEE_RATE,
      feeCurrency: sym.quote,
      realizedPnl: grossPnl,
      takerOrMaker: "taker",
      timestamp: exitTime,
    });
  }

  return rows;
}

// Все демо-филлы помечены этим префиксом в tradeId — по нему же их потом
// находит откат. Настоящие филлы бирж такой id не получают.
export { DEMO_TRADE_ID_PREFIX };

const DEMO_FILL_WHERE = { tradeId: { startsWith: DEMO_TRADE_ID_PREFIX } } as const;

/** Сколько на счёте НАСТОЯЩИХ (не демо) филлов. */
export async function countRealFills(accountId: string): Promise<number> {
  return prisma.fill.count({ where: { accountId, NOT: DEMO_FILL_WHERE } });
}

/** Сколько на счёте демо-филлов (0 → откатывать нечего). */
export async function countDemoFills(accountId: string): Promise<number> {
  return prisma.fill.count({ where: { accountId, ...DEMO_FILL_WHERE } });
}

// Ключи аннотаций, принадлежащих ИМЕННО демо-сделкам: собираются из самих
// демо-филлов тем же reconstructTrades, что строит сделки. Снести все
// аннотации счёта нельзя — на нём лежат разметка и стопы реальных сделок
// (ровно это и случалось при повторном нажатии «Демо»).
async function demoTradeKeys(accountId: string): Promise<string[]> {
  const fills = await prisma.fill.findMany({
    where: { accountId, ...DEMO_FILL_WHERE },
    orderBy: { timestamp: "asc" },
    select: {
      symbol: true, base: true, quote: true, market: true, side: true,
      price: true, amount: true, fee: true, feeCurrency: true,
      realizedPnl: true, timestamp: true, exchange: true, accountId: true,
    },
  });
  if (!fills.length) return [];
  return reconstructTrades(fills as FillInput[]).map((t) => t.id);
}

/**
 * Удалить демо-данные счёта: филлы, аннотации демо-сделок и пересобрать
 * материализованные сделки. Возвращает число удалённых филлов.
 */
export async function removeDemoData(
  accountId: string,
  userId: string,
): Promise<number> {
  const keys = await demoTradeKeys(accountId);
  const { count } = await prisma.fill.deleteMany({
    where: { accountId, ...DEMO_FILL_WHERE },
  });
  if (keys.length) {
    await prisma.tradeAnnotation.deleteMany({
      where: { userId, tradeKey: { in: keys } },
    });
  }
  // Филлов стало меньше → материализованные сделки пересобираем целиком.
  await rebuildAccountTrades(accountId);
  return count;
}

export async function seedDemoData(
  accountId: string,
  exchange: string,
  userId: string,
): Promise<number> {
  // Clear any previous demo fills and their annotations for a clean slate.
  await removeDemoData(accountId, userId);

  const rows = generateDemoFills(accountId, exchange);
  await prisma.fill.createMany({ data: rows });
  // Массовая замена филлов → полная пересборка материализованных сделок.
  await rebuildAccountTrades(accountId);

  // Reconstruct trades from the generated fills and attach random annotations,
  // so the demo also populates the ТВХ / тип-входа columns.
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      entryPointOptions: true,
      entryTypeOptions: true,
      mistakeOptions: true,
      patternOptions: true,
    },
  });
  const entryPoints = parseOptions(user?.entryPointOptions, DEFAULT_ENTRY_POINTS);
  const entryTypes = parseOptions(user?.entryTypeOptions, DEFAULT_ENTRY_TYPES);
  const mistakes = parseOptions(user?.mistakeOptions, DEFAULT_MISTAKES);
  const patterns = parseOptions(user?.patternOptions, DEFAULT_PATTERNS);

  const fills: FillInput[] = rows.map((r) => ({
    symbol: r.symbol,
    base: r.base,
    quote: r.quote,
    market: r.market,
    side: r.side,
    price: r.price,
    amount: r.amount,
    fee: r.fee,
    feeCurrency: r.feeCurrency,
    timestamp: r.timestamp,
    exchange: r.exchange,
    accountId: r.accountId,
  }));

  const trades = reconstructTrades(fills);
  const annotations = trades
    .map((t) => {
      const isLong = t.side === "long";
      // Logged stop-loss on ~70% of trades, placed coherently so the R-multiple
      // is realistic: losers ≈ -1R (stopped out, occasional slippage to ~-1.3R),
      // winners +1.2..3R. Stop sits on the correct side of entry.
      const hasStop = Math.random() < 0.7;
      let stopLoss: number | null = null;
      if (hasStop) {
        const move = Math.abs(t.exitPrice - t.entryPrice);
        let riskDist: number;
        if (t.result === "loss") {
          const lossR = 1 + (Math.random() < 0.25 ? Math.random() * 0.3 : 0);
          riskDist = move / lossR;
        } else if (t.result === "win") {
          const targetR = 1.2 + Math.random() * 1.8;
          riskDist = move / targetR;
        } else {
          riskDist = t.entryPrice * (0.01 + Math.random() * 0.02);
        }
        if (riskDist > 0) {
          const sl = isLong ? t.entryPrice - riskDist : t.entryPrice + riskDist;
          if (sl > 0) stopLoss = Number(sl.toFixed(6));
        }
      }
      // mistakes are more common on losers
      const mistakeProb = t.result === "loss" ? 0.5 : 0.12;
      return {
        userId,
        tradeKey: t.id,
        // leave some trades unmarked for realism
        entryPoint: Math.random() < 0.8 && entryPoints.length ? pick(entryPoints) : null,
        entryType: Math.random() < 0.75 && entryTypes.length ? pick(entryTypes) : null,
        mistake: Math.random() < mistakeProb && mistakes.length ? pick(mistakes) : null,
        pattern: Math.random() < 0.85 && patterns.length ? pick(patterns) : null,
        stopLoss,
        note: null as string | null,
      };
    })
    .filter((a) => a.entryPoint || a.entryType || a.mistake || a.pattern || a.stopLoss != null);

  if (annotations.length) {
    await prisma.tradeAnnotation.createMany({ data: annotations });
  }

  // Give the demo account a deposit so the capital field / risk manager work.
  // Только если баланса ещё нет: на счёте с реальными данными демо не должно
  // затирать настоящий депозит.
  const acc = await prisma.exchangeAccount.findUnique({
    where: { id: accountId },
    select: { balance: true },
  });
  if (!acc?.balance) {
    await prisma.exchangeAccount.update({
      where: { id: accountId },
      data: { balance: DEMO_BALANCE, balanceAt: new Date() },
    });
  }

  return rows.length;
}
