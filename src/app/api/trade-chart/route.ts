import { candleWindow } from "@/lib/analytics/candleWindow";
import { NextResponse } from "next/server";
import { getAuthUser, unauthorized, badRequest } from "@/lib/api";
import { getPublicExchange, isExchangeId, type MarketKind } from "@/lib/exchanges";

export const maxDuration = 30;

// Returns OHLCV candles around a trade's time window for the hover preview.
// Uses public market data (no API keys needed).
export async function GET(req: Request) {
  const user = await getAuthUser();
  if (!user) return unauthorized();

  const url = new URL(req.url);
  const exchange = url.searchParams.get("exchange") ?? "";
  const symbol = url.searchParams.get("symbol") ?? "";
  const market = url.searchParams.get("market") ?? "spot";
  const from = Number(url.searchParams.get("from"));
  const to = Number(url.searchParams.get("to"));

  if (!isExchangeId(exchange)) return badRequest("Неподдерживаемая биржа");
  if (!symbol) return badRequest("Не указан символ");
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) {
    return badRequest("Некорректный временной диапазон");
  }

  const { start, end, tf, limit } = candleWindow(from, to);
  const kind: MarketKind = market === "spot" ? "spot" : "swap";

  try {
    const ex = await getPublicExchange(exchange, kind);
    if (!ex.has["fetchOHLCV"]) {
      return NextResponse.json({ candles: [], timeframe: tf });
    }
    const raw = (await ex.fetchOHLCV(symbol, tf, Math.floor(start), limit)) as number[][];
    const candles = raw
      .filter((c) => c[0] >= start && c[0] <= end)
      .map((c) => [c[0], c[1], c[2], c[3], c[4]]);
    return NextResponse.json({ candles, timeframe: tf });
  } catch (err) {
    // Market data unavailable (geo-block, delisted symbol, rate limit...) —
    // the client falls back to a schematic chart.
    return NextResponse.json(
      { candles: [], timeframe: tf, error: (err as Error).message },
      { status: 200 },
    );
  }
}
