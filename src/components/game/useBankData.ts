import { useCallback, useEffect, useRef, useState } from "react";

// Курс инструмента меняется каждый тик. Сводка меняется по операции
// или при смене параметров запроса и загружается независимо от тиков.
export function useBankData<T>(url: string) {
  const request = useRef<AbortController | null>(null);
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    try {
      const response = await fetch(url, {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
      });
      const value: T | null = response.ok ? await response.json() : null;
      if (!controller.signal.aborted) setData(value);
    } catch {
      if (!controller.signal.aborted) setData(null);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [url]);

  useEffect(() => {
    void load();
    return () => request.current?.abort();
  }, [load]);

  return { data, loading, load };
}
