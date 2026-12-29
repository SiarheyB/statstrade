import { useEffect, useState } from "react";

// One request per visible panel. Overlay markers and their expanded table
// consume the same response. Never keep polling hidden panels.
export function useMapDetail<T>(url: string | null) {
  const [result, setResult] = useState<{ url: string; data?: T; error?: string }>();
  useEffect(() => {
    if (!url) return;
    const endpoint = url;
    let active: AbortController | null = null;
    let timer: ReturnType<typeof setTimeout>;
    let due = 0;
    let stopped = false;
    async function refresh() {
      if (stopped) return;
      clearTimeout(timer);
      if (document.hidden || !navigator.onLine) {
        active?.abort();
        active = null;
        return;
      }
      if (active) return;
      const wait = due - Date.now();
      if (wait > 0) {
        timer = setTimeout(refresh, wait);
        return;
      }
      const ctrl = new AbortController();
      active = ctrl;
      try {
        const response = await fetch(endpoint, { signal: ctrl.signal });
        const payload = await response.json().catch(() => ({}));
        if (ctrl.signal.aborted) return;
        if (!response.ok) {
          setResult({ url: endpoint, error: payload.error || "Error" });
          if (response.status === 401 || response.status === 403) stopped = true;
        } else setResult({ url: endpoint, data: payload });
      } catch {
        if (!ctrl.signal.aborted) setResult({ url: endpoint, error: "Network error" });
      } finally {
        if (active === ctrl) active = null;
        if (!ctrl.signal.aborted && !stopped) {
          due = Date.now() + 15_000;
          timer = setTimeout(refresh, 15_000);
        }
      }
    }
    void refresh();
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("online", refresh);
    window.addEventListener("offline", refresh);
    return () => {
      stopped = true;
      active?.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("online", refresh);
      window.removeEventListener("offline", refresh);
    };
  }, [url]);
  const current = result?.url === url ? result : undefined;
  return { data: current?.data, error: current?.error ?? null, loading: !!url && !current };
}
