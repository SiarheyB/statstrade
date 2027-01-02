import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useDashboardLoad } from "../useDashboardLoad";

describe("useDashboardLoad", () => {
  it("cancels the old request and ignores its late failure", async () => {
    let reject!: () => void;
    const slow = vi.fn((_signal: AbortSignal) => new Promise<void>((_, fail) => { reject = fail; }));
    const current = vi.fn(async (_signal: AbortSignal) => {});
    const { result, rerender, unmount } = renderHook(
      (load: (signal: AbortSignal) => Promise<void>) => useDashboardLoad(load),
      { initialProps: slow },
    );
    expect(result.current.loading).toBe(true);
    rerender(current);
    expect(slow.mock.calls[0][0].aborted).toBe(true);
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => reject());
    expect(result.current.failed).toBe(false);
    expect(current).toHaveBeenCalledTimes(1);
    unmount();
    expect(current.mock.calls[0][0].aborted).toBe(true);
  });

  it("refreshes the latest filter when a previous save completes", async () => {
    const load = vi.fn(async (_signal: AbortSignal, _refresh: boolean) => {});
    const next = vi.fn(async (_signal: AbortSignal, _refresh: boolean) => {});
    const { result, rerender, unmount } = renderHook(
      (fn: typeof load) => useDashboardLoad(fn),
      { initialProps: load },
    );
    const refreshAfterSave = result.current.reload;
    rerender(next);
    await act(async () => { await refreshAfterSave(); });
    expect(load).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledTimes(2);
    unmount();
    await refreshAfterSave();
    expect(next).toHaveBeenCalledTimes(2);
  });

  it("retries after a network failure and updates only on a new revision", async () => {
    const load = vi.fn(async (_signal: AbortSignal, _refresh: boolean) => {});
    load.mockRejectedValueOnce(new Error("offline"));
    const { rerender, result } = renderHook(
      (revision: number) => useDashboardLoad(load, { revision }),
      { initialProps: 1 },
    );
    await waitFor(() => expect(result.current.failed).toBe(true));
    await act(async () => result.current.reload(true));
    expect(result.current.failed).toBe(false);
    expect(load.mock.calls[1][1]).toBe(true);
    rerender(1);
    expect(load).toHaveBeenCalledTimes(2);
    rerender(2);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(load).toHaveBeenCalledTimes(3);
  });
});
