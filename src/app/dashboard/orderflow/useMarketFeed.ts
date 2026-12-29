"use client";

import { useEffect, useState } from "react";
import { MINUTE } from "@/lib/depth";

type State<T> = { data: T; error?: never } | { data: null; error?: string };

// The map can change its symbol without remounting the canvas. Never expose a
// response for the old URL, even during the render before effect cleanup.
export function useMarketFeed<T extends { minute: number; tapeEnabled?: boolean }>(
  url: string | null,
  merge?: (old: T | undefined, update: T) => T,
): State<T> {
  const [state, setResult] = useState<{ url: string; value: State<T> }>();
  useEffect(() => {
    if (!url) return;
    const endpoint = url;
    const setState = (value: State<T>) => setResult({ url: endpoint, value });
    let previous: T | undefined;
    let nextAt = 0;
    let retryIn = 15_000;
    let timer: ReturnType<typeof setTimeout>;
    let active: AbortController | null = null;
    let stopped = false;

    function pause() {
      clearTimeout(timer);
      active?.abort();
      active = null;
    }

    function schedule(delay: number) {
      nextAt = Date.now() + delay;
      timer = setTimeout(resume, delay);
    }

    function resume() {
      if (stopped) return;
      if (document.visibilityState !== "visible" || !navigator.onLine) {
        pause();
        if (!navigator.onLine) {
          nextAt = 0;
          setState({ data: null, error: "of.feed.offline" });
        }
        return;
      }
      if (active) return;
      clearTimeout(timer);
      const remaining = nextAt - Date.now();
      if (remaining > 0 && remaining <= 2 * MINUTE) {
        timer = setTimeout(resume, remaining);
      } else {
        // После сна или долгого отсутствия не выдаём старые события за текущие.
        if (nextAt && Math.abs(remaining) > 5_000) setState({ data: null });
        void refresh();
      }
    }

    function retry(message: string) {
      setState({ data: null, error: message });
      schedule(retryIn);
      retryIn = Math.min(retryIn * 2, 2 * MINUTE);
    }

    async function refresh() {
      const controller = new AbortController();
      active = controller;
      timer = setTimeout(() => {
        pause();
        retry("of.feed.timeout");
      }, 12_000);
      try {
        let path = endpoint;
        if (merge && previous) {
          path += (endpoint.includes("?") ? "&" : "?") + "since=" + previous.minute;
          if (previous.tapeEnabled !== undefined) path += "&tape=" + Number(previous.tapeEnabled);
        }
        const response = await fetch(path, { signal: controller.signal, cache: "no-store" });
        if (controller.signal.aborted) return;
        if (response.status === 401 || response.status === 403) {
          stopped = true;
          pause();
          setState({ data: null, error: "of.feed.denied" });
          return;
        }
        if (!response.ok) throw new Error();
        const update: T = await response.json();
        if (controller.signal.aborted) return;
        clearTimeout(timer);
        retryIn = 15_000;
        previous = merge ? merge(previous, update) : update;
        setState({ data: previous });
        // Интервал сообщает сервер, часы пользователя могут спешить или отставать.
        const delay = Number(response.headers.get("X-Refresh-In"));
        schedule(delay >= 1_000 && delay <= MINUTE ? delay : MINUTE);
      } catch {
        if (controller.signal.aborted) return;
        clearTimeout(timer);
        retry("of.feed.error");
      } finally {
        if (active === controller) active = null;
      }
    }

    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online", resume);
    window.addEventListener("offline", resume);
    resume();
    return () => {
      stopped = true;
      pause();
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", resume);
      window.removeEventListener("offline", resume);
    };
  }, [url, merge]);
  return state?.url === url ? state.value : { data: null };
}
