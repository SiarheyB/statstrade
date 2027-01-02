import { afterEach, expect, it, vi } from "vitest";
import { render, waitFor } from "@testing-library/react";
import TrafficBeacon from "../TrafficBeacon";

vi.mock("next/navigation", () => ({ usePathname: () => "/news" }));
afterEach(() => {
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

it("respects the server cooldown across page loads and resumes afterwards", async () => {
  const send = vi.fn(async () => new Response(null, { status: 429, headers: { "Retry-After": "30" } }));
  vi.stubGlobal("fetch", send);
  render(<TrafficBeacon />).unmount();
  await waitFor(() => expect(Number(sessionStorage.getItem("ts_beacon_resume"))).toBeGreaterThan(Date.now()));
  render(<TrafficBeacon />).unmount();
  expect(send).toHaveBeenCalledTimes(1);
  sessionStorage.setItem("ts_beacon_resume", String(Date.now() - 1));
  render(<TrafficBeacon />);
  expect(send).toHaveBeenCalledTimes(2);
});
