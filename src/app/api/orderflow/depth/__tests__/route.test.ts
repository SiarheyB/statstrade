import { afterEach, beforeEach, it, expect, vi } from "vitest";
import { isDemoBlocked } from "@/lib/demoAccess";
const m = vi.hoisted(() => ({ user: vi.fn(), feature: vi.fn(), load: vi.fn() }));
vi.mock("@/lib/api", () => ({
  getAuthUser: m.user,
  unauthorized: () => new Response(null, { status: 401 }),
  forbidden: () => new Response(null, { status: 403 }),
  badRequest: () => new Response(null, { status: 400 }),
  serverError: () => new Response(null, { status: 500 }),
}));
vi.mock("@/lib/featureConfig", () => ({ getFeatureConfig: m.feature }));
vi.mock("@/lib/depthData", () => ({ createDepthReader: () => m.load }));
import { GET } from "../route";
const get = (q = "") => GET(new Request("http://localhost/api/orderflow/depth?" + q));
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1800000015000);
  vi.resetAllMocks();
  m.user.mockResolvedValue({ userId: "1" });
  m.feature.mockResolvedValue({ enabled: true });
  m.load.mockImplementation(async (symbol, interval, minute) => ({ symbol, interval, minute, panels: [] }));
});
afterEach(() => vi.useRealTimers());
it("shares requests per symbol/interval/minute, never caches authorization", async () => {
  expect(isDemoBlocked("/dashboard/orderflow/depth")).toBe(true);
  const responses = await Promise.all(Array.from({ length: 10 }, (_, i) => get("since=" + i)));
  expect(m.load).toHaveBeenCalledTimes(1);
  expect(m.load).toHaveBeenCalledWith("BTCUSDT", "1h", 1799999940000);
  expect(responses[0].headers.get("Cache-Control")).toContain("no-store");
  expect(responses[0].headers.get("X-Refresh-In")).toBe("55000");
  m.feature.mockImplementation(async (key) => ({ enabled: key !== "orderflowDepth" }));
  expect((await get()).status).toBe(403);
  expect(m.load).toHaveBeenCalledTimes(1);
  m.feature.mockResolvedValue({ enabled: false });
  expect((await get()).status).toBe(403);
  m.feature.mockResolvedValue({ enabled: true });
  m.user.mockResolvedValue({ demo: true });
  expect((await get()).status).toBe(403);
  m.user.mockResolvedValue(null);
  expect((await get()).status).toBe(401);
});
it("respects indicator access on cache hits without mutating the shared depth data", async () => {
  const q = "symbol=ETHUSDT&interval=15m";
  m.load.mockResolvedValue({
    minute: 1799999940000,
    panels: [{ exchange: "binance-spot", bars: [{ flow: [10, 5, 6], tradeDelta: -2, levels: [20] }] }],
  });
  m.feature.mockImplementation(async (key) => ({
    enabled: key !== "orderflowTape" && key !== "imbalanceIndicator",
  }));
  const limited = await (await get(q)).json();
  expect(limited.panels[0].bars[0]).toMatchObject({ flow: null, tradeDelta: null, levels: [20] });
  expect(limited.tapeEnabled).toBe(false);
  expect(limited.imbalanceEnabled).toBe(false);
  m.feature.mockResolvedValue({ enabled: true });
  expect((await (await get(q)).json()).panels[0].bars[0].tradeDelta).toBe(-2);
  expect(m.load).toHaveBeenCalledTimes(1);
});

it("refreshes the entire series only when the tape permission changes", async () => {
  const minute = 1799999940000;
  const q = "symbol=ETHUSDT&interval=5m&since=" + minute;
  m.load.mockResolvedValue({
    minute,
    interval: "5m",
    profileAt: minute,
    panels: [{ exchange: "binance-spot", bars: [{ t: minute - 900000, flow: [3, 5, 6] }, { t: minute }] }],
  });
  const read = async (tape: number) => (await (await get(q + "&tape=" + tape)).json()).panels[0].bars;
  expect(await read(1)).toHaveLength(1);
  expect(await read(0)).toHaveLength(2);
  m.feature.mockImplementation(async (key) => ({ enabled: key !== "orderflowTape" }));
  const bars = await read(1);
  expect(bars).toHaveLength(2);
  expect(bars[0].flow).toBeNull();
  expect(await read(0)).toHaveLength(1);
  expect(m.load).toHaveBeenCalledTimes(1);
});

it("restricts symbols and windows, retries after DB failure", async () => {
  for (const q of ["symbol=SOLUSDT", "interval=2m", "interval=constructor"])
    expect((await get(q)).status).toBe(400);
  expect(m.load).not.toHaveBeenCalled();
  m.load.mockRejectedValueOnce(Error("private db"));
  const q = "symbol=ETHUSDT&interval=1m";
  expect((await get(q)).status).toBe(500);
  expect((await get(q)).status).toBe(200);
  expect(m.load).toHaveBeenCalledTimes(2);
});
