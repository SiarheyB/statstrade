import { describe, it, expect, beforeEach } from 'vitest';
import {
  asUser,
  asGuest,
  mockGetAuthUser,
} from '@/lib/__tests__/helpers/routeMocks';
import { GET } from '@/app/api/exchanges/route';
import { mockExchangeToggle as exchangeToggle } from "@/lib/__tests__/helpers/routeMocks";


describe('GET /api/exchanges', () => {
  beforeEach(() => {
    mockGetAuthUser.mockReset();
    exchangeToggle.getEnabledExchangeMetas.mockReset();
  });

  it('returns 401 when not authenticated', async () => {
    asGuest();
    const res = await GET();
    expect(res.status).toBe(401);
  });

  it('returns enabled exchanges for authenticated user', async () => {
    asUser();
    exchangeToggle.getEnabledExchangeMetas.mockResolvedValue([
      { id: 'bybit', label: 'Bybit' },
      { id: 'binance', label: 'Binance' },
      { id: 'okx', label: 'OKX' },
    ]);
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.exchanges).toEqual([
      { id: 'bybit', label: 'Bybit' },
      { id: 'binance', label: 'Binance' },
      { id: 'okx', label: 'OKX' },
    ]);
  });
});