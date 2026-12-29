import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  statsVersion,
  bumpStatsVersion,
  getCached,
  getOrLoadStats,
  setCached,
} from "@/lib/statsCache";

describe("statsCache", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2024-01-01T00:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns version 0 for an unknown user and bumps it", () => {
    const before = statsVersion("u1");
    bumpStatsVersion("u1");
    expect(statsVersion("u1")).toBe(before + 1);
  });

  it("stores and retrieves a value within the TTL", () => {
    setCached("k", { trades: [1, 2] });
    expect(getCached("k")).toEqual({ trades: [1, 2] });
  });

  it("returns undefined for an unknown key", () => {
    expect(getCached("nope")).toBeUndefined();
  });

  it("shares one cold load per account, filter and version, even for oversized results", async () => {
    const huge = { trades: new Array(8001) };
    const load = vi.fn(async () => huge);
    await Promise.all(Array.from({ length: 10 }, () => getOrLoadStats("oversized", load)));
    expect(load).toHaveBeenCalledTimes(1);
    expect(getCached("oversized")).toBeUndefined();
    await getOrLoadStats("oversized", load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("isolates concurrent keys and retries after a failed load", async () => {
    const load = vi.fn(async () => "ok");
    const failed = getOrLoadStats("v1", async () => { throw new Error("db"); });
    await expect(getOrLoadStats("v2", load)).resolves.toBe("ok");
    await expect(failed).rejects.toThrow("db");
    await getOrLoadStats("v1", load);
    await getOrLoadStats("v2", load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("expires entries after the TTL", () => {
    setCached("k", { trades: [] });
    expect(getCached("k")).toBeDefined();
    vi.advanceTimersByTime(61_000);
    expect(getCached("k")).toBeUndefined();
  });

  it("does not cache payloads exceeding the per-user trade cap", () => {
    const huge = { trades: Array.from({ length: 9000 }, (_, i) => i) };
    setCached("big", huge);
    expect(getCached("big")).toBeUndefined();
  });
});
