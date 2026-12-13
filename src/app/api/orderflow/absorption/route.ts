/**
 * GET /api/orderflow/absorption — Absorption Pattern Detector
 *
 * Ищет паттерны накопления/распределения: узкий диапазон + аномальный объём +
 * дельта около нуля. Использует ObFootprint (buyVol, sellVol) и ObCandle.
 *
 * Query: symbol, exchange, period, minVolumeMultiplier, maxRangeBars,
 *        maxDeltaRatio, minCandles, lookback
 * Auth: session
 * Cache: 12s TTL
 */

import { NextResponse } from 'next/server';
import { getAuthUser, unauthorized, badRequest, serverError } from '@/lib/api';
import { orderflowAccessError } from '@/lib/orderflowAccess';
import { computeAbsorption } from '@/lib/orderflow';
import { createRouteCache } from '@/lib/routeCache';

import { closedWindow } from "../indicatorWindow";

export const maxDuration = 30;

const PERIODS: Record<string, number> = {
  '1m': 60_000,
  '5m': 300_000,
  '15m': 900_000,
  '30m': 1_800_000,
  '1h': 3_600_000,
  '4h': 14_400_000,
  '12h': 43_200_000,
  '1d': 86_400_000,
  '1w': 604_800_000,
  '24h': 86_400_000,
  '2d': 172_800_000,
  '7d': 604_800_000,
  '30d': 2_592_000_000,
};

const cache = createRouteCache(12_000);

export async function GET(req: Request) {
  // 1. Auth
  const user = await getAuthUser();
  if (!user) return unauthorized();
  const denied = await orderflowAccessError();
  if (denied) return denied;

  const url = new URL(req.url);

  // 3. Params
  const searchParams = url.searchParams;
  const symbol = searchParams.get('symbol')?.toUpperCase();
  const exchange = searchParams.get('exchange') ?? 'binance-futures';
  const period = searchParams.get('period') ?? '5m';
  const minVolumeMultiplier = Number(searchParams.get('minVolumeMultiplier') ?? '2');
  const maxRangeBars = Number(searchParams.get('maxRangeBars') ?? '3');
  const maxDeltaRatio = Number(searchParams.get('maxDeltaRatio') ?? '0.15');
  const minCandles = Number(searchParams.get('minCandles') ?? '2');
  const lookback = Number(searchParams.get('lookback') ?? '10');

  if (!symbol) return badRequest('symbol is required');
  if (!/^[A-Z0-9-]+$/.test(symbol)) return badRequest('invalid symbol');
  if (!Object.hasOwn(PERIODS, period)) return badRequest(`invalid period, must be one of: ${Object.keys(PERIODS).join(', ')}`);

  if (![minVolumeMultiplier, maxRangeBars, maxDeltaRatio].every(Number.isFinite)
    || minVolumeMultiplier <= 0 || maxRangeBars <= 0 || maxDeltaRatio < 0 || maxDeltaRatio > 1
    || !Number.isInteger(lookback) || lookback < 1 || !Number.isInteger(minCandles)
    || minCandles < 1 || lookback + minCandles > 100) return badRequest('invalid absorption parameters');
  const cacheKey = JSON.stringify([symbol, exchange, period, minVolumeMultiplier, maxRangeBars, maxDeltaRatio, minCandles, lookback]);
  const interval = period === '24h' ? '1d' : period === '7d' ? '1w' : period;

  try {
    const data = await cache.fetch(cacheKey, async () => {
      const step = PERIODS[period];
      const { fromMs, toMs } = closedWindow(interval, step, step * 100);

      const result = await computeAbsorption(
        symbol,
        exchange,
        interval,
        fromMs,
        toMs,
        { minVolumeMultiplier, maxRangeBars, maxDeltaRatio, minCandles, lookback },
      );

      return {
        symbol,
        exchange,
        period,
        from: fromMs,
        to: toMs,
        absorption: result,
      };
    });
    return NextResponse.json(data);
  } catch (error) {
    return serverError(`[absorption] ${(error as Error).message}`);
  }
}
