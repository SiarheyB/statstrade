import { NextResponse } from "next/server";
import { getAuthUser, unauthorized, forbidden, badRequest, serverError } from "@/lib/api";
import { getFeatureConfig } from "@/lib/featureConfig";
import { indicatorSettings } from "@/lib/orderflowSettings";
import { orderflowAccessError } from "@/lib/orderflowAccess";
import { computeDivergence } from "@/lib/orderflow";
import { createRouteCache } from "@/lib/routeCache";

import { closedWindow } from "../indicatorWindow";

export const maxDuration = 30;

// Периоды для Divergence Scanner: ключ → длительность в мс.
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

// Кэш ответа (TTL 12с, как в основном /api/orderflow).
const TTL_MS = 12000;
const cache = createRouteCache(TTL_MS);

export async function GET(req: Request) {
  const user = await getAuthUser();
  if (!user) return unauthorized();
  const denied = await orderflowAccessError();
  if (denied) return denied;
  const { enabled, ...config } = await getFeatureConfig("divergenceScanner");
  if (!enabled) return forbidden("Дивергенции отключены администратором.");
  const schema = indicatorSettings.divergenceScanner;
  const settings = schema.safeParse(config).data ?? schema.parse({});
  const { minDivergenceBars, maxDivergenceBars } = settings;

  const url = new URL(req.url);
  const symbol = (url.searchParams.get("symbol") ?? "BTCUSDT").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const exchange = (url.searchParams.get("exchange") ?? "binance-futures").toLowerCase().replace(/[^a-z0-9-]/g, "");
  const periodKey = url.searchParams.get("period") ?? DEFAULT_PERIOD;
  const minStrengthParam = url.searchParams.get("minStrength");
  const lookbackParam = url.searchParams.get("lookbackBars");

  // Валидация символа.
  if (symbol.length < 5) {
    return badRequest("Некорректный символ: минимальная длина 5 символов");
  }

  // Валидация period.
  const periodMs = PERIOD_MS[periodKey];
  if (!Object.hasOwn(PERIOD_MS, periodKey)) {
    return badRequest(`Некорректный период: ${periodKey}. Допустимые: ${Object.keys(PERIOD_MS).join(", ")}`);
  }

  // Валидация minStrength.
  let minStrength = settings.minStrength;
  if (minStrengthParam) {
    minStrength = Number(minStrengthParam);
    if (!Number.isInteger(minStrength) || minStrength < 1 || minStrength > 5) {
      return badRequest("minStrength должен быть числом от 1 до 5");
    }
  }

  // Валидация lookbackBars.
  let lookbackBars = settings.lookbackBars;
  if (lookbackParam) {
    lookbackBars = Number(lookbackParam);
    if (!Number.isInteger(lookbackBars) || lookbackBars < 10 || lookbackBars > 200) {
      return badRequest("lookbackBars должен быть числом от 10 до 200");
    }
  }

  // Проверка кэша.
  const interval = url.searchParams.get("interval") ?? "1h";
  const steps: Record<string, number> = { "1m": 60000, "5m": 300000, "15m": 900000, "1h": 3600000, "4h": 14400000, "12h": 43200000, "1d": 86400000, "1w": 604800000 };
  if (!Object.hasOwn(steps, interval)) return badRequest("Некорректный таймфрейм");
  const cacheKey = [symbol, exchange, periodKey, minStrength, lookbackBars, interval, minDivergenceBars, maxDivergenceBars].join(":");
  try {
    const data = await cache.fetch(cacheKey, async () => {
      const step = steps[interval];
      const { fromMs, toMs } = closedWindow(interval, step, Math.max(periodMs, step * lookbackBars));

      const result = await computeDivergence(symbol, exchange, interval, fromMs, toMs, {
        minStrength,
        lookbackBars,
        minDivergenceBars,
        maxDivergenceBars,
      });

      return {
        symbol,
        exchange,
        period: periodKey,
        from: fromMs,
        to: toMs,
        divergence: result,
      };
    });
    return NextResponse.json(data);
  } catch (e) {
    return serverError(`[divergence] ${(e as Error).message}`);
  }
}
