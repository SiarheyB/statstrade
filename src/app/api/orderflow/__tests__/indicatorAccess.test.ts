import { beforeEach, expect, it, vi } from "vitest";
import { asUser, mockFeatureConfig } from "@/lib/__tests__/helpers/routeMocks";
import {
  computeDivergence,
  computeImbalance,
  computeSpeedOfTape,
  computeVolumeProfile,
} from "@/lib/orderflow";
import { GET as profile } from "../volume-profile/route";
import { GET as divergence } from "../divergence/route";
import { GET as imbalance } from "../imbalance/route";

vi.mock("@/lib/orderflow", () => ({
  computeVolumeProfile: vi.fn(),
  computeDivergence: vi.fn(),
  computeImbalance: vi.fn(),
  computeSpeedOfTape: vi.fn(),
}));

const request = () => new Request("http://localhost/api/orderflow/?symbol=ETHUSDT");
const config = mockFeatureConfig.getFeatureConfig;
beforeEach(() => {
  vi.clearAllMocks();
  asUser();
  config.mockResolvedValue({ enabled: true });
});

it.each([
  ["volumeProfile", profile],
  ["divergenceScanner", divergence],
  ["imbalanceIndicator", imbalance],
] as const)("checks %s before serving a cached response", async (key, get) => {
  expect((await get(request())).status).toBe(200);
  config.mockImplementation(async (k) => ({ enabled: k !== key }));
  expect((await get(request())).status).toBe(403);
});

it("uses the current admin values in indicator calculations and invalidates the effective cache key", async () => {
  config.mockImplementation(async (key) => ({
    enabled: true,
    ...(
      {
        volumeProfile: { bins: 58, valueAreaPct: 0.6 },
        divergenceScanner: { minStrength: 3, lookbackBars: 60, minDivergenceBars: 4, maxDivergenceBars: 32 },
        imbalanceIndicator: {
          lowImbalanceThreshold: -0.8,
          highImbalanceThreshold: 0.85,
          speedWindowMs: 120000,
        },
      } as Record<string, object>
    )[key],
  }));
  for (const get of [profile, divergence, imbalance]) expect((await get(request())).status).toBe(200);
  expect(vi.mocked(computeVolumeProfile).mock.calls[0].at(-1)).toEqual({ bins: 58, valueAreaPct: 0.6 });
  expect(vi.mocked(computeDivergence).mock.calls[0].at(-1)).toEqual({
    minStrength: 3,
    lookbackBars: 60,
    minDivergenceBars: 4,
    maxDivergenceBars: 32,
  });
  expect(vi.mocked(computeImbalance).mock.calls[0].at(-1)).toEqual({ low: -0.8, high: 0.85 });
  expect(vi.mocked(computeSpeedOfTape).mock.calls[0].at(-1)).toBe(120000);
});
