import { describe, it, expect, beforeEach } from "vitest";
import {
  asGuest,
  asAdmin,
  asNonAdmin,
  mockGetAdminSession,
  mockGetAuthUser,
  mockRecordAudit,
} from "@/lib/__tests__/helpers/routeMocks";
import { GET, PATCH } from "@/app/api/admin/features/route";
import { mockFeatureConfig as featureConfig } from "@/lib/__tests__/helpers/routeMocks";

const base = "https://example.com/api/admin/features";

beforeEach(() => {
  mockGetAuthUser.mockReset();
  mockGetAdminSession.mockReset();
  mockRecordAudit.mockReset();
  featureConfig.getFeatureConfig.mockReset();
  featureConfig.setFeatureConfig.mockReset();
  featureConfig.getAllFeatureConfigs.mockReset();
});

describe("GET /api/admin/features", () => {
  it("returns 404 when no admin session", async () => {
    asNonAdmin();
    asGuest();
    const res = await GET();
    expect(res.status).toBe(404);
  });

  it("returns features for admin", async () => {
    asAdmin();
    asGuest();
    featureConfig.getAllFeatureConfigs.mockResolvedValue([
      { key: "playbooks", enabled: true, config: {} },
    ]);
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body.features)).toBe(true);
  });
});

describe("PATCH /api/admin/features", () => {
  it.each(["orderflowDepth", "orderflowTape"])("audits updates to %s", async key => {
    asAdmin();
    const res = await PATCH(new Request(base, {method: "PATCH", body: JSON.stringify({key, enabled:false})}));
    expect(res.status).toBe(200);
    expect(featureConfig.setFeatureConfig).toHaveBeenCalledWith(key, {enabled:false, config:undefined});
    expect(mockRecordAudit).toHaveBeenCalledWith(expect.anything(), "feature.config", expect.objectContaining({targetId:key}));
  });

  it.each([
    ["volumeProfile", {bins: 1000000}],
    ["divergenceScanner", {minDivergenceBars: 12, maxDivergenceBars: 2}],
    ["imbalanceIndicator", {speedWindowMs: 1}],
    ["orderflowTape", {enabled: 0}],
  ])("rejects unsafe or inconsistent settings for %s", async (key, config) => {
    asAdmin();
    const res = await PATCH(new Request(base, {method:"PATCH", body:JSON.stringify({key, config})}));
    expect(res.status).toBe(400);
    expect(featureConfig.setFeatureConfig).not.toHaveBeenCalled();
  });
  it("returns 404 when no admin session", async () => {
    asNonAdmin();
    asGuest();
    const res = await PATCH(
      new Request(base, {
        method: "PATCH",
        body: JSON.stringify({ key: "news", enabled: true }),
      }),
    );
    expect(res.status).toBe(404);
  });

  it("returns 400 for unknown feature key", async () => {
    asAdmin();
    asGuest();
    const res = await PATCH(
      new Request(base, {
        method: "PATCH",
        body: JSON.stringify({ key: "not_a_feature", enabled: true }),
      }),
    );
    expect(res.status).toBe(400);
  });

  it("returns 400 on malformed JSON body", async () => {
    asAdmin();
    asGuest();
    const res = await PATCH(
      new Request(base, {
        method: "PATCH",
        body: "not-json",
      }),
    );
    expect(res.status).toBe(400);
  });

  it("sets a feature config for admin", async () => {
    asAdmin();
    asGuest();
    featureConfig.setFeatureConfig.mockResolvedValueOnce(undefined);
    featureConfig.getAllFeatureConfigs.mockResolvedValueOnce([
      { key: "playbooks", enabled: false, config: {} },
    ]);
    const res = await PATCH(
      new Request(base, {
        method: "PATCH",
        body: JSON.stringify({ key: "playbooks", enabled: false }),
      }),
    );
    expect(res.status).toBe(200);
    expect(featureConfig.setFeatureConfig).toHaveBeenCalledWith("playbooks", {
      enabled: false,
      config: undefined,
    });
    expect(mockRecordAudit).toHaveBeenCalled();
  });
});
