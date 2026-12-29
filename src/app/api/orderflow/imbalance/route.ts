import { NextResponse } from "next/server";
import { getAuthUser, unauthorized, forbidden, badRequest, serverError } from "@/lib/api";
import { getFeatureConfig } from "@/lib/featureConfig";
import { indicatorSettings } from "@/lib/orderflowSettings";
import { orderflowAccessError } from "@/lib/orderflowAccess";
import { computeImbalance, computeSpeedOfTape } from "@/lib/orderflow";
import { createRouteCache } from "@/lib/routeCache";

export const maxDuration = 30;

// Периоды (те же, что в /api/orderflow/divergence).
const PERIOD_MS: Record<string, number> = {
  "1h": 3_600_000,
  "4h": 14_400_000,
  "12h": 43_200_000,
  "24h": 86_400_000,
  "2d": 172_800_000,
  "7d": 604_800_000,
  "30d": 2_592_000_000,
};
const DEFAULT_PERIOD = "24h";

// Кэш (TTL 12с).
const TTL_MS = 12000;
const cache = createRouteCache(TTL_MS);

export async function GET(req: Request) {
  const user = await getAuthUser();
  if (!user) return unauthorized();
  const denied = await orderflowAccessError();
  if (denied) return denied;
  const { enabled, ...config } = await getFeatureConfig("imbalanceIndicator");
  if (!enabled) return forbidden("Дисбаланс отключён администратором.");
  const schema = indicatorSettings.imbalanceIndicator;
  const { highImbalanceThreshold: high, lowImbalanceThreshold: low, speedWindowMs } =
    schema.safeParse(config).data ?? schema.parse({});

  const url = new URL(req.url);
  const symbol = (url.searchParams.get("symbol") ?? "BTCUSDT").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const exchange = (url.searchParams.get("exchange") ?? "binance-futures").toLowerCase().replace(/[^a-z0-9-]/g, "");
  const periodKey = url.searchParams.get("period") ?? DEFAULT_PERIOD;

  // Валидация символа.
  if (symbol.length < 5) {
    return badRequest("Некорректный символ: минимальная длина 5 символов");
  }

  // Валидация period.
  const periodMs = PERIOD_MS[periodKey];
  if (!Object.hasOwn(PERIOD_MS, periodKey)) {
    return badRequest(`Некорректный период: ${periodKey}. Допустимые: ${Object.keys(PERIOD_MS).join(", ")}`);
  }

  // Проверка кэша.
  const cacheKey = [symbol, exchange, periodKey, high, low, speedWindowMs].join(":");
  try {
    const data = await cache.fetch(cacheKey, async () => {
      const toMs = Date.now();
      const fromMs = toMs - periodMs;

      const [imbalance, speedOfTape] = await Promise.all([
        computeImbalance(symbol, exchange, fromMs, toMs, 240, { high, low }),
        computeSpeedOfTape(symbol, exchange, fromMs, toMs, speedWindowMs),
      ]);

      return {
        symbol,
        exchange,
        period: periodKey,
        from: fromMs,
        to: toMs,
        imbalance,
        speedOfTape,
      };
    });
    return NextResponse.json(data);
  } catch (e) {
    return serverError(`[imbalance] ${(e as Error).message}`);
  }
}
