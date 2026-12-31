import { describe, it, expect, beforeEach } from "vitest";
import { asUser, asGuest, mockPrisma, mockGetAuthUser, mockFeatureConfig } from "@/lib/__tests__/helpers/routeMocks";
import { GET } from "@/app/api/orderflow/meta/route";


describe("GET /api/orderflow/meta", () => {
  beforeEach(() => {
    mockGetAuthUser.mockReset();
    mockPrisma.$queryRaw.mockResolvedValue([]);
    mockPrisma.collectorConfig.findMany.mockResolvedValue([]);
  });

  it("returns 401 when not authenticated", async () => {
    asGuest();
    const res = await GET();
    expect(res.status).toBe(401);
  });

  it("returns 200 with symbols/exchanges/minCoins", async () => {
    asUser();
    mockPrisma.$queryRaw.mockResolvedValue([{ symbol: "BTCUSDT", exchange: "binance-futures" }]);
    mockPrisma.collectorConfig.findMany.mockResolvedValue([
      { symbol: "BTCUSDT", market: "futures", minCoins: 100, collectAll: false },
    ]);
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.symbols).toEqual(["BTCUSDT"]);
    expect(body.exchanges).toEqual(["binance-futures"]);
    expect(body.minCoins).toEqual({ "BTCUSDT|futures": 100 });
    expect(body.indicators).toMatchObject({orderflowTape:true, orderflowDepth:true});
  });

  it("keeps the normal market threshold outside Binance compact storage", async () => {
    asUser();
    mockPrisma.collectorConfig.findMany.mockResolvedValue([
      { symbol: "BTCUSDT", market: "futures", minCoins: 500, collectAll: false, compactDefault: true },
    ]);
    const body = await (await GET()).json();
    expect(body.minCoins).toEqual({ "BTCUSDT|futures": 500, "BTCUSDT|binance-futures": 0 });
  });

  it("returns only indicator switches in the existing metadata response", async () => {
    asUser();
    mockFeatureConfig.getFeatureConfig.mockImplementation(async (key) => ({enabled:key !== "orderflowDepth", bins:30}));
    try {
      const body = await (await GET()).json();
      expect(body.indicators).toEqual({
        volumeProfile:true, divergenceScanner:true, imbalanceIndicator:true, orderflowDepth:false, orderflowTape:true,
      });
    } finally {
      mockFeatureConfig.getFeatureConfig.mockResolvedValue({enabled:true});
    }
  });
});
