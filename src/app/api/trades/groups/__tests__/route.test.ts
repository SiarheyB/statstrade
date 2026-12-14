import { beforeEach, describe, expect, it, vi } from "vitest";
import { asUser, mockPrisma } from "@/lib/__tests__/helpers/routeMocks";
import { POST } from "../route";

vi.mock("@/lib/analytics/rr", () => ({ recomputeRRForAccount: vi.fn() }));

describe("POST /api/trades/groups", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    asUser();
    mockPrisma.exchangeAccount.findMany.mockResolvedValue([{ id: "a" }, { id: "b" }]);
  });

  it.each([
    [{ accountId: "b" }, "mixedAccounts"],
    [{ market: "cfd" }, "mixedMarkets"],
    [{ source: "mt4" }, "mixedMarkets"],
  ] as const)("отклоняет разные рынки до записи в БД (%o)", async (difference, reason) => {
    const first = {
      accountId: "a", externalId: "1", market: "forex", source: "mt5", symbol: "USDCAD", side: "short",
    };
    const second = { ...first, ...difference, externalId: "2" };
    mockPrisma.importedTrade.findMany.mockResolvedValue([first, second]);
    const response = await POST(new Request("https://example.com/api/trades/groups", {
      method: "POST",
      body: JSON.stringify({ tradeIds: ["a:1", `${second.accountId}:2`] }),
    }));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: reason });
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
  });
});
