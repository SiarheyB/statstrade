import type { Metrics } from "./analytics/metrics";
import type { TradeSide, TradeResult } from "./analytics/types";

// Trade as serialized over the API (Dates become ISO strings).
export type SerializedTrade = {
  isDemo?: boolean;
  id: string;
  symbol: string;
  base: string;
  quote: string;
  market: string;
  exchange: string;
  accountId: string;
  side: TradeSide;
  entryTime: string;
  exitTime: string;
  durationMs: number;
  qty: number;
  entryPrice: number;
  exitPrice: number;
  grossPnl: number;
  fees: number;
  netPnl: number;
  returnPct: number;
  fillCount: number;
  result: TradeResult;
  entryPoint: string | null;
  entryType: string | null;
  mistake: string | null;
  pattern: string | null;
  stopLoss: number | null;
  // Ручной риск сделки (деньги / % от капитала). Задан — R считается от
  // него, см. manualRiskAmount() в lib/risk.ts.
  riskAmount: number | null;
  riskPct: number | null;
  // Ручная пометка «вышел в безубыток» — сделка не считается убытком в
  // статистике, см. lib/analytics/breakeven.ts.
  breakeven: boolean;
  // R-multiple посчитан один раз на сервере (см. /api/stats) — учитывает
  // риск-профиль аккаунта, если он включён; иначе по дистанции стопа.
  rr: number | null;
  note: string | null;
  imageUrl: string | null;
  imageProvider: string | null;
  imagePublicUrl: string | null;
  // Forex / imported-trade extras (undefined for crypto trades).
  lots?: number;
  pips?: number | null;
  swap?: number;
  commission?: number;
  assetClass?: string;
  accountCurrency?: string;
  // Объединение нескольких позиций в одну сделку (см. lib/trades/grouping.ts).
  // groupKey есть и у строки-группы, и у её участников — по нему клиент
  // собирает блок. Агрегаты (memberCount, разброс стопов) только у группы.
  groupKey?: string;
  isGroup?: true;
  memberCount?: number;
  stopSpread?: number | null;
  stopMin?: number | null;
  stopMax?: number | null;
};

export type AccountSummary = {
  id: string;
  label: string;
  exchange: string;
  balance: number | null;
};

export type StatsResponse = {
  metrics: Metrics;
  // Массива сделок здесь НЕТ намеренно: постраничный список отдаёт
  // /api/trades, дневную сетку — /api/calendar, а всё, что раньше считалось
  // на клиенте по всей истории (гистограммы, тренд 30д), считает сервер.
  fillCount: number;
  symbols: string[];
  accounts: AccountSummary[];
  entryPointOptions: string[];
  entryTypeOptions: string[];
  mistakeOptions: string[];
  patternOptions: string[];
};
