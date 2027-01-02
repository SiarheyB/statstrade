// MFE/MAE закрытых сделок — считаются ОДИН РАЗ и сохраняются в Trade.
//
// Раньше это жило целиком в браузере: `lib/analytics/exitEfficiency.ts` на
// каждый клик «Посчитать» на странице «Аналитика» делал до maxTrades запросов
// к публичному API биржи за свечами, считал MFE/MAE и выбрасывал результат.
// Следующий клик повторял всё заново — десятки секунд и риск словить
// rate-limit. У ЗАКРЫТОЙ сделки эти величины неизменны, так что это ровно тот
// случай, который нужно посчитать один раз.
//
// Заполняется фоново, порциями (см. вызовы в instrumentation.ts и
// /api/exit-efficiency). Планировщик для этого НЕ используется: на проде
// ENABLE_SCHEDULER=false (синк гоняет системный крон хоста), и воркер бы там
// просто не запускался.

import { buildSchematic } from "./demoCandles";
import { candleWindow, holdingCandles } from "./candleWindow";
import { prisma } from "@/lib/db";
import { getPublicExchange, type MarketKind } from "@/lib/exchanges";
import { isExchangeId } from "@/lib/exchangeIds";
import { computeExitAnalysis, candlesLookReal, type Candle } from "./exitAnalysis";

// Сколько раз пробуем сделку, прежде чем считать её безнадёжной (делистнутая
// пара, биржа не отдаёт историю так глубоко). Совпадает с условием частичного
// индекса Trade_mfe_queue_idx — менять только вместе с миграцией.
const MAX_ATTEMPTS = 3;

type QueuedTrade = {
  id: string;
  isDemo: boolean;
  exchange: string;
  symbol: string;
  market: string;
  side: string;
  entryPrice: number;
  exitPrice: number;
  entryTime: Date;
  exitTime: Date;
};

async function fetchCandles(t: QueuedTrade): Promise<Candle[] | null> {
  if (!isExchangeId(t.exchange)) return null;
  const from = t.entryTime.getTime();
  const to = t.exitTime.getTime();
  const { start, end, tf, limit } = candleWindow(from, to);
  const kind: MarketKind = t.market === "spot" ? "spot" : "swap";

  const ex = await getPublicExchange(t.exchange, kind);
  if (!ex.has["fetchOHLCV"]) return null;
  const raw = (await ex.fetchOHLCV(t.symbol, tf, Math.floor(start), limit)) as number[][];
  return raw
    .filter((c) => c[0] >= start && c[0] <= end)
    .map((c) => ({ t: c[0], o: c[1], h: c[2], l: c[3], c: c[4] }));
}

// Запускает `worker` над `items`, держа не более `concurrency` в полёте.
async function runPool<T>(items: T[], concurrency: number, worker: (item: T) => Promise<void>) {
  let i = 0;
  async function next(): Promise<void> {
    const idx = i++;
    if (idx >= items.length) return;
    await worker(items[idx]);
    return next();
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, next));
}

type Reason = "unsupported" | "noBars" | "priceMismatch" | "incomplete" | "noFullBar" | "invalidPrice" | "exchange";
export type MfeFillResult = {
  picked: number;
  filled: number;
  failed: number;
  reasons?: Partial<Record<Reason, number>>;
};

// Used both for the regular queue and for checking pre-migration results.
// No persistence here. Failed checks must leave existing values intact.
export async function analyzeClosedTrade(t: QueuedTrade): Promise<
  { result: NonNullable<ReturnType<typeof computeExitAnalysis>> } | { reason: Reason }
> {
  let candles: Candle[];
  if (t.isDemo) {
    // Upgraded databases can have demo trades from before the source flag.
    candles = buildSchematic(t);
  } else {
    let raw: Candle[] | null;
    try {
      raw = await fetchCandles(t);
    } catch {
      return { reason: "exchange" };
    }
    if (!raw) return { reason: "unsupported" };
    if (!raw.length) return { reason: "noBars" };
    candles = holdingCandles(raw, +t.entryTime, +t.exitTime);
    if (!candles.length) {
      const { interval } = candleWindow(+t.entryTime, +t.exitTime);
      const first = Math.ceil(+t.entryTime / interval) * interval;
      return { reason: first + interval > +t.exitTime ? "noFullBar" : "incomplete" };
    }
    if (!candlesLookReal(candles, t.entryPrice, t.exitPrice)) return { reason: "priceMismatch" };
  }
  const result = computeExitAnalysis(candles, t.side === "long" ? "long" : "short", t.entryPrice, t.exitPrice);
  if (!result) return { reason: "invalidPrice" };
  return { result };
}

// Досчитать MFE/MAE для порции сделок, у которых его ещё нет.
//
// Идемпотентно и безопасно вызывать часто: когда очередь пуста, запрос ничего
// не находит и функция сразу выходит. Ошибки отдельной сделки не роняют
// остальные — только увеличивают её счётчик попыток.
export async function fillMissingMfe(
  opts: { limit?: number; concurrency?: number; accountIds?: string[] } = {},
): Promise<MfeFillResult> {
  const limit = Math.max(1, Math.min(200, opts.limit ?? 25));
  const concurrency = Math.max(1, Math.min(5, opts.concurrency ?? 3));

  const queued = (await prisma.trade.findMany({
    where: {
      mfeAt: null, mfeAttempts: { lt: MAX_ATTEMPTS },
      ...(opts.accountIds ? { accountId: { in: opts.accountIds } } : {}),
    },
    // Свежие сделки важнее: именно их пользователь смотрит на «Аналитике».
    orderBy: { exitTime: "desc" },
    take: limit,
    select: {
      id: true, isDemo: true, exchange: true, symbol: true, market: true, side: true,
      entryPrice: true, exitPrice: true, entryTime: true, exitTime: true,
    },
  })) as QueuedTrade[];
  if (queued.length === 0) return { picked: 0, filled: 0, failed: 0 };

  let filled = 0;
  let failed = 0;

  const reasons: Partial<Record<Reason, number>> = {};
  async function skip(t: QueuedTrade, reason: Reason) {
    await prisma.trade.update({
      where: { id: t.id },
      data: { mfeAttempts: { increment: 1 } },
    });
    reasons[reason] = (reasons[reason] ?? 0) + 1;
    failed++;
  }

  await runPool(queued, concurrency, async (t) => {
    const analysis = await analyzeClosedTrade(t);
    if ("reason" in analysis) return skip(t, analysis.reason);
    const { result } = analysis;
    // A DB error is not an exchange miss. Let the caller report it without
    // using up an attempt on a trade whose candles may be perfectly valid.
    await prisma.trade.update({
      where: { id: t.id },
      data: { ...result, mfeAt: new Date() },
    });
    filled++;
  });
  return { picked: queued.length, filled, failed, ...(failed ? { reasons } : {}) };
}
