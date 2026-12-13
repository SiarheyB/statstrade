// Чат и рынок стратегий — то, что превращает таблицу рейтинга в мир.
//
// Три решения, которые стоит объяснить:
//
// 1. К сообщению можно приложить ИДЕЮ: инструмент, таймфрейм и свою
//    разметку. Это работает только потому, что рынок общий — собеседник
//    открывает ровно тот же график. Раньше, когда цены считал каждый
//    браузер, показывать друг другу уровни было бессмысленно.
// 2. Стратегия продаётся как КОПИЯ ПРАВИЛ, а не как подписка: купил —
//    настройки бота твои навсегда, второй раз ту же стратегию не продать.
//    Подписка потребовала бы регулярных списаний и учёта, а ценности игроку
//    добавила бы ноль.
// 3. Деньги автору приходят не «на сервер», а в очередь на получение
//    (pendingPayout) — тем же способом, что проценты по займам: игровой
//    баланс живёт в браузере, сервер ведёт только обязательства.
import { prisma } from "@/lib/db";
import { recordEvent } from "@/lib/game/world";

export const MAX_MESSAGE_LENGTH = 400;
export const CHAT_PAGE_SIZE = 60;
// Не чаще одного сообщения в три секунды: чат на десяток игроков не нуждается
// в защите от флуда сложнее этой.
export const MESSAGE_COOLDOWN_MS = 3000;

// ── Очистка чата ──────────────────────────────────────────────────────────
//
// Канал живёт ограниченный срок и потом стирается ЦЕЛИКОМ, а не по одному
// сообщению. Разговор годовой давности не разговор, а свалка: искать в нём
// нечего, а новичок, открывший чат, первым делом упирается в чужие реплики
// из позапрошлого месяца. Общий зал и разговоры про инструменты живут три
// дня, канал фонда — неделю: там договариваются о деньгах, и решение
// недельной давности ещё может понадобиться.
//
// Срок отсчитывается от САМОГО СТАРОГО сообщения канала, а не от «каждую
// среду в полночь». Так канал не нужно ни за чем помнить: очистили — окно
// началось заново с первой новой реплики. И человеку это объяснимо одной
// фразой: «чат живёт три дня».
export const CHAT_LIFETIME_MS: Record<string, number> = {
  general: 3 * 24 * 60 * 60 * 1000,
  market: 3 * 24 * 60 * 60 * 1000,
  fund: 7 * 24 * 60 * 60 * 1000,
};

/** Срок жизни канала. Каналы фонда приходят как `fund:<id>`. */
export function lifetimeOf(channel: string): number {
  if (channel.startsWith("fund")) return CHAT_LIFETIME_MS.fund;
  return CHAT_LIFETIME_MS[channel] ?? CHAT_LIFETIME_MS.general;
}

/**
 * Когда канал очистится: самое старое сообщение плюс срок жизни.
 * `null` — чат пуст, стирать нечего и обещать нечего.
 */
export async function clearsAt(channel: string, now = Date.now()): Promise<number | null> {
  const oldest = await prisma.gameChatMessage.findFirst({
    where: { channel },
    orderBy: { createdAt: "asc" },
    select: { createdAt: true },
  });
  if (!oldest) return null;
  return Math.max(now, oldest.createdAt.getTime() + lifetimeOf(channel));
}

/**
 * Стереть каналы, у которых вышел срок.
 *
 * Удаляем НАСОВСЕМ, а не помечаем: смысл очистки в том, чтобы старого не
 * осталось. Снятые модератором сообщения уходят вместе со всеми — они и так
 * жили только ради разбирательства, а через три дня разбирать уже нечего.
 */
export async function purgeExpiredChats(now = Date.now()): Promise<{ channel: string; removed: number }[]> {
  const channels = await prisma.gameChatMessage.groupBy({
    by: ["channel"],
    _min: { createdAt: true },
  });
  const cleared: { channel: string; removed: number }[] = [];
  for (const row of channels) {
    const oldest = row._min.createdAt;
    if (!oldest) continue;
    if (now - oldest.getTime() < lifetimeOf(row.channel)) continue;
    const res = await prisma.gameChatMessage.deleteMany({ where: { channel: row.channel } });
    if (res.count > 0) cleared.push({ channel: row.channel, removed: res.count });
  }
  return cleared;
}

export const MIN_STRATEGY_PRICE = 0;
export const MAX_STRATEGY_PRICE = 500_000;
export const MAX_STRATEGIES_PER_AUTHOR = 5;

export type ChatError = "muted" | "empty" | "too_long" | "too_fast" | "unknown_channel" | "not_in_fund";
export type ChatResult<T> = { ok: true; value: T } | { ok: false; error: ChatError };

/** Каналы: общий зал, разговоры про инструменты и закрытый канал фонда. */
export function normalizeChannel(raw: string, fundId: string | null): string | null {
  if (raw === "general" || raw === "market") return raw;
  if (raw === "fund") return fundId ? `fund:${fundId}` : null;
  return null;
}

export interface ChatIdea {
  assetId?: string | null;
  tf?: string | null;
  drawings?: unknown;
}

export async function postMessage(
  playerId: string,
  nickname: string,
  channel: string,
  text: string,
  idea?: ChatIdea,
): Promise<ChatResult<{ id: string }>> {
  const clean = text.trim().replace(/\s+/g, " ");
  if (clean.length === 0) return { ok: false, error: "empty" };
  if (clean.length > MAX_MESSAGE_LENGTH) return { ok: false, error: "too_long" };

  // Мут проверяем здесь, а не в маршруте: писать в чат можно из трёх мест
  // (общий зал, рынок, канал фонда), и обойти запрет, зайдя не с той двери,
  // быть не должно.
  const drawings = idea?.drawings ? JSON.stringify(idea.drawings) : null;
  if (drawings && drawings.length > 8000) return { ok: false, error: "too_long" };

  const result = await prisma.$transaction<ChatResult<{ id: string }>>(async (tx) => {
    const [author] = await tx.$queryRaw<{ mutedUntil: Date | null }[]>`
      SELECT "mutedUntil" FROM "GamePlayer" WHERE id = ${playerId} FOR UPDATE
    `;
    if (author?.mutedUntil && author.mutedUntil.getTime() > Date.now()) {
      return { ok: false, error: "muted" };
    }

    const last = await tx.gameChatMessage.findFirst({
      where: { playerId },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    });
    if (last && Date.now() - last.createdAt.getTime() < MESSAGE_COOLDOWN_MS) {
      return { ok: false, error: "too_fast" };
    }

    const message = await tx.gameChatMessage.create({
      data: {
        channel,
        playerId,
        text: clean,
        assetId: idea?.assetId ?? null,
        tf: idea?.tf ?? null,
        // Разметку храним строкой: она нужна целиком и только для показа —
        // запросов «по точкам» не бывает.
        drawings: drawings,
      },
    });
    return { ok: true, value: { id: message.id } };
  });
  if (!result.ok) return result;
  if (idea?.assetId) {
    await recordEvent(playerId, "idea_shared", { nickname, assetId: idea.assetId });
  }
  return result;
}

export async function readMessages(channel: string, limit = CHAT_PAGE_SIZE) {
  const rows = await prisma.gameChatMessage.findMany({
    // Снятые модератором сообщения из ленты исчезают, но в базе остаются:
    // разобраться потом, за что наказали, иначе будет нечем.
    where: { channel, removedAt: null },
    orderBy: { createdAt: "desc" },
    take: Math.min(CHAT_PAGE_SIZE, limit),
    select: {
      id: true,
      text: true,
      assetId: true,
      tf: true,
      drawings: true,
      createdAt: true,
      player: { select: { id: true, nickname: true, rankKey: true } },
    },
  });
  return rows.reverse().map((row) => ({
    id: row.id,
    text: row.text,
    assetId: row.assetId,
    tf: row.tf,
    drawings: row.drawings ? safeParse(row.drawings) : null,
    createdAt: row.createdAt.getTime(),
    author: row.player,
  }));
}

function safeParse(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

// ── Рынок стратегий ───────────────────────────────────────────────────────

export type StrategyError = "invalid_name" | "invalid_price" | "too_many" | "not_found" | "own_strategy" | "already_bought";
export type StrategyResult<T> = { ok: true; value: T } | { ok: false; error: StrategyError };

export interface StrategyConfig {
  strategy: string;
  assetId: string;
  riskPct: number;
  stopPct: number;
  takePct: number;
}

export async function publishStrategy(
  authorId: string,
  nickname: string,
  name: string,
  description: string,
  price: number,
  config: StrategyConfig,
  botId?: string,
): Promise<StrategyResult<{ id: string }>> {
  const cleanName = name.trim().replace(/\s+/g, " ");
  if (cleanName.length < 3 || cleanName.length > 40) return { ok: false, error: "invalid_name" };
  if (!(price >= MIN_STRATEGY_PRICE) || price > MAX_STRATEGY_PRICE) return { ok: false, error: "invalid_price" };
  const count = await prisma.gameStrategy.count({ where: { authorId } });
  if (count >= MAX_STRATEGIES_PER_AUTHOR) return { ok: false, error: "too_many" };

  const strategy = await prisma.gameStrategy.create({
    data: {
      authorId,
      name: cleanName,
      description: description.trim().slice(0, 200) || null,
      price,
      config: JSON.stringify(config),
      // Запоминаем бота, из которого стратегию опубликовали: по нему автор
      // потом присылает результат, не подбирая стратегию по настройкам.
      botId: botId ?? null,
    },
  });
  await recordEvent(authorId, "strategy_published", { nickname, strategy: cleanName, price });
  return { ok: true, value: { id: strategy.id } };
}

export async function buyStrategy(buyerId: string, nickname: string, strategyId: string): Promise<StrategyResult<{ price: number; config: StrategyConfig; name: string }>> {
  const strategy = await prisma.gameStrategy.findUnique({ where: { id: strategyId } });
  if (!strategy) return { ok: false, error: "not_found" };
  if (strategy.authorId === buyerId) return { ok: false, error: "own_strategy" };
  const bought = await prisma.$transaction(async (tx) => {
    const { count } = await tx.gameStrategyPurchase.createMany({
      data: [{ strategyId, buyerId, price: strategy.price }],
      skipDuplicates: true,
    });
    if (!count) return false;
    await tx.gameStrategy.update({ where: { id: strategyId }, data: { purchases: { increment: 1 } } });
    await tx.gamePlayer.update({ where: { id: strategy.authorId }, data: { pendingPayout: { increment: strategy.price } } });
    return true;
  });
  if (!bought) return { ok: false, error: "already_bought" };

  await recordEvent(buyerId, "strategy_bought", { nickname, strategy: strategy.name, price: strategy.price });

  return {
    ok: true,
    value: { price: strategy.price, name: strategy.name, config: safeParse(strategy.config) as StrategyConfig },
  };
}

export async function listStrategies(playerId: string) {
  const [rows, mine] = await Promise.all([
    prisma.gameStrategy.findMany({
      orderBy: [{ purchases: "desc" }, { createdAt: "desc" }],
      take: 30,
      select: {
        id: true,
        name: true,
        description: true,
        price: true,
        purchases: true,
        createdAt: true,
        config: true,
        trades: true,
        winRate: true,
        avgPnl: true,
        reportedAt: true,
        author: { select: { id: true, nickname: true, rankKey: true, contractsPassed: true } },
      },
    }),
    prisma.gameStrategyPurchase.findMany({ where: { buyerId: playerId }, select: { strategyId: true } }),
  ]);
  const bought = new Set(mine.map((r) => r.strategyId));
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    description: row.description,
    price: row.price,
    purchases: row.purchases,
    createdAt: row.createdAt.getTime(),
    config: safeParse(row.config) as StrategyConfig,
    // Трек-рекорд отдаём, только если сделок хватает для вывода. Пять
    // сделок — это не история стратегии, а совпадение, и подписать их
    // «доходность 80%» значило бы помогать продавать кота в мешке.
    record:
      row.trades != null && row.trades >= MIN_PROVEN_TRADES
        ? { trades: row.trades, winRate: row.winRate ?? 0, avgPnl: row.avgPnl ?? 0, reportedAt: row.reportedAt?.getTime() ?? null }
        : null,
    author: row.author,
    owned: bought.has(row.id) || row.author.id === playerId,
  }));
}

/** Сколько сделок должно быть у бота, чтобы его результат считался историей. */
export const MIN_PROVEN_TRADES = 20;

/**
 * Обновить трек-рекорд своих стратегий.
 *
 * Присылает КЛИЕНТ АВТОРА при синхронизации мира — сервер игровых сделок не
 * видит вовсе (счёт живёт в браузере). Обновляем только строки, где автор
 * совпадает: иначе результат чужой стратегии можно было бы переписать.
 */
export async function reportStrategyRecords(
  authorId: string,
  records: Array<{ strategyId: string; trades: number; winRate: number; avgPnl: number }>,
): Promise<number> {
  let updated = 0;
  for (const record of records.slice(0, MAX_STRATEGIES_PER_AUTHOR)) {
    if (![record.trades, record.winRate, record.avgPnl].every(Number.isFinite) || record.trades < 0 || record.trades > 2147483647) continue;
    const res = await prisma.gameStrategy.updateMany({
      where: { id: record.strategyId, authorId },
      data: {
        trades: Math.round(record.trades),
        winRate: Math.max(0, Math.min(1, record.winRate)),
        avgPnl: record.avgPnl,
        reportedAt: new Date(),
      },
    });
    updated += res.count;
  }
  return updated;
}

// ── Модерация ─────────────────────────────────────────────────────────────

/** На сколько по умолчанию закрывают доступ к чату. */
export const DEFAULT_MUTE_MINUTES = 60;

/**
 * Снять сообщение.
 *
 * Не удаляем, а помечаем: пропавшая реплика выглядит как сбой, а разобраться
 * потом, за что человека наказали, было бы нечем.
 */
export async function removeMessage(messageId: string): Promise<boolean> {
  const res = await prisma.gameChatMessage.updateMany({
    where: { id: messageId, removedAt: null },
    data: { removedAt: new Date() },
  });
  return res.count > 0;
}

/** Закрыть игроку чат на срок. `minutes = 0` снимает мут. */
export async function mutePlayer(playerId: string, minutes: number): Promise<Date | null> {
  const mutedUntil = minutes > 0 ? new Date(Date.now() + minutes * 60_000) : null;
  await prisma.gamePlayer.update({ where: { id: playerId }, data: { mutedUntil } });
  return mutedUntil;
}

/** Последние сообщения всех каналов — то, что смотрит модератор. */
export async function recentMessagesForReview(limit = 50) {
  const rows = await prisma.gameChatMessage.findMany({
    orderBy: { createdAt: "desc" },
    take: Math.min(200, limit),
    select: {
      id: true,
      channel: true,
      text: true,
      createdAt: true,
      removedAt: true,
      player: { select: { id: true, nickname: true, mutedUntil: true } },
    },
  });
  return rows.map((row) => ({
    id: row.id,
    channel: row.channel,
    text: row.text,
    createdAt: row.createdAt.getTime(),
    removed: row.removedAt != null,
    author: {
      id: row.player.id,
      nickname: row.player.nickname,
      mutedUntil: row.player.mutedUntil?.getTime() ?? null,
    },
  }));
}
