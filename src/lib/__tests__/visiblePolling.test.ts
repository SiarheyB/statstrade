import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { startVisiblePolling } from "@/lib/visiblePolling";

let hidden = false;
function visibility(value: boolean) {
  hidden = value;
  document.dispatchEvent(new Event("visibilitychange"));
}
beforeEach(() => {
  hidden = false;
  vi.useFakeTimers();
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("skips a hidden tab, refreshes immediately on return, and cleans up", async () => {
  visibility(true);
  const poll = vi.fn(async () => {});
  const stop = startVisiblePolling(poll, 1000);
  await vi.advanceTimersByTimeAsync(5000);
  expect(poll).not.toHaveBeenCalled();
  visibility(false);
  expect(poll).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1000);
  expect(poll).toHaveBeenCalledTimes(2);
  visibility(true);
  await vi.advanceTimersByTimeAsync(10000);
  expect(poll).toHaveBeenCalledTimes(2);
  stop();
  visibility(false);
  await vi.advanceTimersByTimeAsync(1000);
  expect(poll).toHaveBeenCalledTimes(2);
  expect(vi.getTimerCount()).toBe(0);
});

it("does not start a parallel request while a slow one is pending", async () => {
  let release!: () => void;
  const poll = vi.fn(() => new Promise<void>((resolve) => { release = resolve; }));
  const stop = startVisiblePolling(poll, 1000);
  visibility(true);
  visibility(false);
  await vi.advanceTimersByTimeAsync(5000);
  expect(poll).toHaveBeenCalledTimes(1);
  release();
  await vi.advanceTimersByTimeAsync(1000);
  expect(poll).toHaveBeenCalledTimes(2);
  stop();
  release();
  await vi.advanceTimersByTimeAsync(1000);
  expect(vi.getTimerCount()).toBe(0);
});

it("allows waiting for the first tick when server data is already available", async () => {
  const poll = vi.fn(async () => {});
  const stop = startVisiblePolling(poll, 1000, false);
  expect(poll).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1000);
  expect(poll).toHaveBeenCalledTimes(1);
  stop();
});
