// Minimal fill shape consumed by the analytics layer (subset of the Prisma Fill).
export type FillInput = {
  tradeId?: string;
  symbol: string;
  base: string;
  quote: string;
  market: string; // spot | swap | future
  side: string; // buy | sell
  price: number;
  amount: number;
  fee: number;
  feeCurrency: string | null;
  // Биржевой realized PnL этого филла (фьючерсы: учитывает округления биржи,
  // ADL, ликвидации). null = биржа/старый синк его не отдали.
  realizedPnl?: number | null;
  timestamp: Date;
  exchange: string;
  accountId: string;
};

export type TradeSide = "long" | "short";
export type TradeResult = "win" | "loss" | "breakeven";

// A reconstructed round-trip trade (open -> close of a position).
export type RoundTripTrade = {
  isDemo?: boolean;
  id: string;
  symbol: string;
  base: string;
  quote: string;
  market: string;
  exchange: string;
  accountId: string;
  side: TradeSide;
  entryTime: Date;
  exitTime: Date;
  durationMs: number;
  qty: number; // peak position size (base)
  entryPrice: number; // average entry
  exitPrice: number; // average exit
  grossPnl: number; // realized PnL in quote, before fees
  fees: number; // total fees in quote
  netPnl: number; // grossPnl - fees
  returnPct: number; // netPnl / (entryPrice * qty) * 100
  fillCount: number;
  result: TradeResult;
  // Manual annotations (attached after reconstruction).
  entryPoint?: string | null; // ТВХ
  entryType?: string | null; // тип входа
  mistake?: string | null; // ошибка
  pattern?: string | null; // паттерн
  stopLoss?: number | null; // цена стоп-лосса
  rr?: number | null; // R-multiple, посчитан и сохранён (см. lib/analytics/rr.ts)
  note?: string | null; // комментарий к сделке
  imageUrl?: string | null; // ссылка на скриншот сделки (для показа внутри UI)
  imageProvider?: string | null; // "google_drive" | "yandex_disk"
  imagePublicUrl?: string | null; // публичная ссылка, работает без входа в приложение
  // Forex / imported-trade extras (undefined for crypto).
  lots?: number;
  pips?: number | null;
  swap?: number;
  commission?: number;
  assetClass?: string; // "forex" for imported trades
  accountCurrency?: string;
};
