"use client";

// Клиент общего мира: тонкая обёртка над /api/game/*.
//
// Все денежные операции здесь ДВУХСТОРОННИЕ: сервер записывает
// обязательство, а игровой баланс двигает стор (см. gameStore.applyWorldCash).
// Поэтому каждая функция возвращает сумму, которую вызывающий обязан
// применить у себя — забыть это значит потерять деньги игрока.
export interface WorldPlayer {
  id: string;
  nickname: string;
  fundName: string | null;
  rankKey: string;
  prestige: number;
  level: number;
  equity: number;
  contractsPassed: number;
  bestContractPct: number;
  activeStyle: string;
  reliability: number;
  lastSyncAt: string;
  fund: { id: string; name: string } | null;
}

export interface WorldEvent {
  id: string;
  kind: string;
  createdAt: string;
  payload: Record<string, string | number | null>;
}

export interface WorldFund {
  id: string;
  name: string;
  motto: string | null;
  capital: number;
  feePct: number;
  createdAt: string;
  owner: { nickname: string };
  members: { id: string; nickname: string; equity: number; contractsPassed: number }[];
  memberCount: number;
  totalEquity: number;
  power: number;
}

export interface LoanOffer {
  id: string;
  amount: number;
  interestPct: number;
  dueGameDay: number; // в предложении это СРОК в днях, а не день (см. lib/game/loans.ts)
  createdAt: string;
  lender: { id: string; nickname: string; reliability: number } | null;
}

export interface LoanRow {
  id: string;
  amount: number;
  interestPct: number;
  dueGameDay: number;
  status: string;
  lender?: { nickname: string } | null;
  borrower?: { nickname: string } | null;
}

export interface WorldState {
  me: {
    id: string;
    nickname: string;
    rankKey: string;
    prestige: number;
    equity: number;
    contractsPassed: number;
    reliability: number;
    pendingPayout: number;
    isPublic: boolean;
    fundId: string | null;
    creditLimit: number;
    fundShare: number;
  };
  leaderboard: WorldPlayer[];
  feed: WorldEvent[];
  funds: WorldFund[];
  loans: { offers: LoanOffer[]; mine: LoanRow[]; given: LoanRow[] };
  myFund: {
    id: string;
    name: string;
    motto: string | null;
    capital: number;
    feePct: number;
    ownerId: string;
    owner: { nickname: string };
    members: { id: string; nickname: string; equity: number; contractsPassed: number; rankKey: string }[];
  } | null;
}

async function post<T>(url: string, body: unknown): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: (data as { error?: string }).error ?? "Не получилось" };
    return { ok: true, data: data as T };
  } catch {
    return { ok: false, error: "Нет связи с сервером" };
  }
}

export async function fetchWorld(): Promise<WorldState | null> {
  try {
    const res = await fetch("/api/game/world", { signal: AbortSignal.timeout(15000) });
    if (!res.ok) return null;
    return (await res.json()) as WorldState;
  } catch {
    return null;
  }
}

export interface SyncSnapshot {
  fundName: string | null;
  rankKey: string;
  prestige: number;
  level: number;
  equity: number;
  contractsPassed: number;
  bestContractPct: number;
  activeStyle: string;
  gameDay: number;
}

export interface SyncResult {
  claimed: number;
  defaulted: number;
  reliability: number;
  nickname: string;
  seizedItems?: string[];
  /** Выиграно на аукционе изъятого — добавить себе в собственность. */
  wonItems?: string[];
}

export function syncSnapshot(snapshot: SyncSnapshot) {
  return post<SyncResult>("/api/game/sync", snapshot);
}

export function updateProfile(patch: { isPublic?: boolean }) {
  return (async () => {
    try {
      const res = await fetch("/api/game/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return { ok: false as const, error: (data as { error?: string }).error ?? "Не получилось" };
      return { ok: true as const, data: data as { nickname: string; isPublic: boolean } };
    } catch {
      return { ok: false as const, error: "Нет связи с сервером" };
    }
  })();
}

export const loans = {
  offer: (amount: number, interestPct: number, termDays: number) =>
    post<{ id: string }>("/api/game/loans", { action: "offer", amount, interestPct, termDays }),
  cancel: (loanId: string) => post<{ refund: number }>("/api/game/loans", { action: "cancel", loanId }),
  take: (loanId: string, gameDay: number, perkBonus: number) =>
    post<{ amount: number; dueGameDay: number }>("/api/game/loans", { action: "take", loanId, gameDay, perkBonus }),
  repay: (loanId: string) => post<{ paid: number }>("/api/game/loans", { action: "repay", loanId }),
};

// ── Рынок ─────────────────────────────────────────────────────────────────
// Цены и свечи приходят с сервера: рынок общий, история лежит в базе.

export interface ServerQuote {
  price: number;
  dayChangePct: number;
}

export interface ServerNews {
  id: string;
  ts: number;
  assetId: string | null;
  sector: string | null;
  impact: string;
  headline: string;
  shockPct: number;
}

export interface QuotesResponse {
  now: number;
  quotes: Record<string, ServerQuote>;
  news: ServerNews[];
  regime: { type: string; daysInRegime: number; driftModifier: number; volModifier: number };
}

export async function fetchQuotes(assetIds: string[], newsSince?: number): Promise<QuotesResponse | null> {
  if (assetIds.length === 0) return null;
  try {
    const params = new URLSearchParams({ assets: assetIds.join(",") });
    if (newsSince) params.set("newsSince", String(newsSince));
    const res = await fetch(`/api/game/quotes?${params.toString()}`, { signal: AbortSignal.timeout(12000) });
    if (!res.ok) return null;
    return (await res.json()) as QuotesResponse;
  } catch {
    return null;
  }
}

export interface ServerCandle {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

/**
 * Результат загрузки свечей с различением «пусто» и «не получилось».
 *
 * Раньше любой сбой (429 от лимита, 500, обрыв сети) превращался в пустой
 * массив — и график рисовал «Копим данные по цене…», как у бумаги, которая
 * только что вышла на биржу. На форексе с месяцами истории это вводило в
 * заблуждение: данные есть, не дошёл один запрос.
 */
export type CandleLoad =
  | { ok: true; candles: ServerCandle[] }
  | { ok: false; status: number | null };

export async function loadCandles(assetId: string, tf: string, limit: number): Promise<CandleLoad> {
  try {
    const res = await fetch(`/api/game/candles?assetId=${encodeURIComponent(assetId)}&tf=${encodeURIComponent(tf)}&limit=${limit}`, { signal: AbortSignal.timeout(12000) });
    if (!res.ok) return { ok: false, status: res.status };
    const data = (await res.json()) as { candles?: ServerCandle[] };
    return { ok: true, candles: data.candles ?? [] };
  } catch {
    return { ok: false, status: null };
  }
}

/** Для догона и ботов: им сбой и пустота равнозначны — берут что есть. */
export async function fetchCandles(assetId: string, tf: string, limit: number): Promise<ServerCandle[]> {
  const res = await loadCandles(assetId, tf, limit);
  return res.ok ? res.candles : [];
}

export const funds = {
  create: (name: string, motto: string, feePct: number) =>
    post<{ id: string; cost: number }>("/api/game/funds", { action: "create", name, motto, feePct }),
  join: (fundId: string) => post<{ name: string }>("/api/game/funds", { action: "join", fundId }),
  leave: () => post<{ refund: number }>("/api/game/funds", { action: "leave" }),
  deposit: (amount: number) => post<{ amount: number }>("/api/game/funds", { action: "deposit", amount }),
  withdraw: (amount: number) => post<{ amount: number }>("/api/game/funds", { action: "withdraw", amount }),
  payout: (amount: number) => post<{ distributed: number }>("/api/game/funds", { action: "payout", amount }),
};

// ── Чат и рынок стратегий ─────────────────────────────────────────────────

export interface ChatMessage {
  id: string;
  text: string;
  assetId: string | null;
  tf: string | null;
  drawings: unknown;
  createdAt: number;
  author: { id: string; nickname: string; rankKey: string };
}

/** Лента канала вместе со сроком его жизни: чат стирается целиком. */
export interface ChatFeed {
  messages: ChatMessage[];
  /** Когда канал очистится, мс. null — чат пуст, стирать нечего. */
  clearsAt: number | null;
  /** Сколько канал живёт от первой реплики, мс. */
  lifetimeMs: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export async function fetchChat(channel: string): Promise<ChatFeed> {
  try {
    const res = await fetch(`/api/game/chat?channel=${encodeURIComponent(channel)}`);
    if (!res.ok) return { messages: [], clearsAt: null, lifetimeMs: 3 * DAY_MS };
    const data = (await res.json()) as Partial<ChatFeed>;
    return {
      messages: data.messages ?? [],
      clearsAt: data.clearsAt ?? null,
      lifetimeMs: data.lifetimeMs ?? 3 * DAY_MS,
    };
  } catch {
    return { messages: [], clearsAt: null, lifetimeMs: 3 * DAY_MS };
  }
}

export function sendChat(body: {
  channel: string;
  text: string;
  assetId?: string | null;
  tf?: string | null;
  drawings?: unknown;
}) {
  return post<{ id: string }>("/api/game/chat", body);
}

export interface StrategyOffer {
  id: string;
  name: string;
  description: string | null;
  price: number;
  purchases: number;
  createdAt: number;
  config: { strategy: string; assetId: string; riskPct: number; stopPct: number; takePct: number };
  author: { id: string; nickname: string; rankKey: string; contractsPassed: number };
  owned: boolean;
  /**
   * Итоги бота автора по этой стратегии. null — сделок пока мало, и
   * показывать «доходность» не по чему: пять сделок это не история.
   */
  record: { trades: number; winRate: number; avgPnl: number; reportedAt: number | null } | null;
}

export async function fetchStrategies(): Promise<StrategyOffer[]> {
  try {
    const res = await fetch("/api/game/strategies");
    if (!res.ok) return [];
    const data = (await res.json()) as { strategies?: StrategyOffer[] };
    return data.strategies ?? [];
  } catch {
    return [];
  }
}

export interface SeasonStandings {
  season: { index: number; startedAt: number; endsAt: number; players: number; minPlayers: number };
  rows: Array<{
    id: string;
    nickname: string;
    rankKey: string;
    activeStyle: string;
    contractsPassed: number;
    returnPct: number;
  }>;
}

export async function fetchSeason(): Promise<SeasonStandings | null> {
  try {
    const res = await fetch("/api/game/season");
    if (!res.ok) return null;
    return (await res.json()) as SeasonStandings;
  } catch {
    return null;
  }
}

export interface TournamentStandings {
  tournament: {
    index: number;
    startsAt: number;
    endsAt: number;
    entryFee: number;
    prizePool: number;
    players: number;
    minPlayers: number;
    prizeShares: number[];
  };
  joined: boolean;
  rows: Array<{
    playerId: string;
    nickname: string;
    rankKey: string;
    activeStyle: string;
    resultPct: number;
  }>;
}

export async function fetchTournament(): Promise<TournamentStandings | null> {
  try {
    const res = await fetch("/api/game/tournament");
    if (!res.ok) return null;
    return (await res.json()) as TournamentStandings;
  } catch {
    return null;
  }
}

/** Записаться в турнир. Взнос списывает клиент — сервер лишь копит фонд. */
export function joinTournament(equity: number) {
  return post<{ entryFee: number; endsAt: number }>("/api/game/tournament", { equity });
}

export interface SignalLeader {
  id: string;
  nickname: string;
  rankKey: string;
  contractsPassed: number;
  prestige: number;
  activeStyle: string;
  feePct: number;
  followers: number;
  signals: number;
  /** Доля опубликованных сигналов, заработавших хоть кому-то деньги — null, если сигналов ещё не было. */
  successRatePct: number | null;
  subscribed: boolean;
  auto: boolean;
}

export interface TradeSignal {
  id: string;
  assetId: string;
  side: string;
  price: number;
  stopPct: number | null;
  takePct: number | null;
  createdAt: number;
  author: { id: string; nickname: string; rankKey: string };
  auto: boolean;
  feePct: number;
}

export async function fetchSignals(): Promise<{ leaders: SignalLeader[]; signals: TradeSignal[] } | null> {
  try {
    const res = await fetch("/api/game/signals");
    if (!res.ok) return null;
    const data = await res.json();
    return { leaders: data.leaders ?? [], signals: data.signals ?? [] };
  } catch {
    return null;
  }
}

export const signals = {
  open: (feePct: number) => post<{ ok: true }>("/api/game/signals", { action: "open", feePct }),
  close: () => post<{ ok: true }>("/api/game/signals", { action: "close" }),
  subscribe: (leaderId: string, auto: boolean) =>
    post<{ feePct: number }>("/api/game/signals", { action: "subscribe", leaderId, auto }),
  unsubscribe: (leaderId: string) => post<{ ok: true }>("/api/game/signals", { action: "unsubscribe", leaderId }),
  /** Публикует клиент ведущего в момент открытия позиции. */
  publish: (body: { assetId: string; side: string; price: number; stopPct?: number | null; takePct?: number | null }) =>
    post<{ ok: true }>("/api/game/signals", { action: "publish", ...body }),
  /**
   * Подписчик закрыл скопированную сделку в плюс — платим ведущему.
   *
   * Отправляем только сигнал и прибыль: получателя и ставку сервер берёт из
   * своих записей, потому что клиенту в этом верить нельзя.
   */
  fee: (signalId: string, profit: number) =>
    post<{ fee: number }>("/api/game/signals", { action: "fee", signalId, profit }),
};

/** Бумага на бирже: акция фонда либо акция/облигация банка игрока. */
export interface FundListing {
  kind: string;
  assetId: string;
  ticker: string;
  name: string;
  totalShares: number;
  sharesSold: number;
  listedAt: number;
  fundId: string | null;
  bankId: string | null;
  capital: number;
  owner: string;
  bookValuePerShare: number;
}

export interface ListingRequirements {
  ageDays: number;
  capital: number;
  members: number;
  ownerContracts: number;
  meets: { age: boolean; capital: boolean; members: boolean; owner: boolean };
  ready: boolean;
}

export async function fetchListings(): Promise<{
  listings: FundListing[];
  myFundId: string | null;
  requirements: ListingRequirements | null;
} | null> {
  try {
    const res = await fetch("/api/game/listing");
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export const listing = {
  list: (ticker: string) => post<{ assetId: string; ticker: string }>("/api/game/listing", { action: "list", ticker }),
  place: (quantity: number) => post<{ sold: number; total: number }>("/api/game/listing", { action: "place", quantity }),
};

export const strategies = {
  publish: (body: { name: string; description?: string; price: number; config: StrategyOffer["config"]; botId?: string }) =>
    post<{ id: string }>("/api/game/strategies", { action: "publish", ...body }),
  /** Отчёт о своих ботах — трек-рекорд опубликованных стратегий. */
  report: (records: Array<{ strategyId: string; trades: number; winRate: number; avgPnl: number }>) =>
    post<{ updated: number }>("/api/game/strategies", { action: "report", records }),
  buy: (strategyId: string) =>
    post<{ price: number; name: string; config: StrategyOffer["config"] }>("/api/game/strategies", {
      action: "buy",
      strategyId,
    }),
};
