"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type Request = (signal: AbortSignal, refresh: boolean) => Promise<void>;
type Options = { enabled?: boolean; revision?: number };
type Result = { request: Request; revision: number; status: "done" | "refreshing" | "failed" };

// Each memoized request describes one filter selection. A new selection is
// loading until its own request settles, without a second render to reset state.
export function useDashboardLoad(request: Request, { enabled = true, revision = 0 }: Options = {}) {
  const [result, setResult] = useState<Result | null>(null);
  const retry = useRef<((refresh: boolean) => Promise<void>) | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let active: AbortController | undefined;
    async function run(refresh: boolean) {
      active?.abort();
      active = new AbortController();
      const { signal } = active;
      try {
        await request(signal, refresh);
        if (!signal.aborted) setResult({ request, revision, status: "done" });
      } catch {
        if (!signal.aborted) setResult({ request, revision, status: "failed" });
      }
    }
    void run(false);
    // A save can finish after a filter change. Reload the current selection
    // even if the click handler was created before that change.
    retry.current = (refresh) => {
      setResult(refresh ? { request, revision, status: "refreshing" } : null);
      return run(refresh);
    };
    return () => {
      active?.abort();
      retry.current = null;
    };
  }, [enabled, request, revision]);

  const reload = useCallback((refresh = false) => retry.current?.(refresh), []);
  const current = result?.request === request && result.revision === revision ? result.status : null;
  return { loading: enabled && !current, refreshing: current === "refreshing", failed: current === "failed", reload };
}
