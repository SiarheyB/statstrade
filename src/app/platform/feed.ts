import { useEffect, useState, useRef } from "react";
import {
  endpoints,
  history,
  live,
  merge,
  quotes,
  type Bar,
  type Frame,
  type Venue,
  type Quote,
} from "./market";

async function read(url: string, signal: AbortSignal) {
  const res = await fetch(url, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
    credentials: "omit",
  });
  if (!res.ok) throw Error(String(res.status));
  return res.json();
}
export function useQuotes(venue: Venue) {
  const [result, set] = useState<{
    venue: Venue;
    list: Quote[];
    failed: boolean;
  }>();
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number;
    async function poll() {
      try {
        const list = quotes(await read(endpoints(venue, "").tickers, signal));
        if (!list.length) throw Error();
        if (!signal.aborted) set({ venue, list, failed: false });
      } catch {
        if (!signal.aborted)
          set((old) => ({
            venue,
            list: old?.venue === venue ? old.list : [],
            failed: true,
          }));
      } finally {
        if (!signal.aborted)
          timer = window.setTimeout(poll, document.hidden ? 90000 : 30000);
      }
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [venue]);
  return result?.venue === venue ? result : undefined;
}
type Series = Partial<Record<Frame, Bar[]>>;
type State = {
  key: string;
  series: Series;
  errors: Frame[];
  streaming: boolean;
  older: (frame: Frame) => Promise<void>;
  paging: Partial<Record<Frame, "busy" | "end" | "error">>;
};
export function useFeed(venue: Venue, symbol: string, intervals: Frame[]) {
  const key = [venue, symbol, ...Array.from(new Set(intervals)).sort()].join(
    "|",
  );
  const [state, set] = useState<State>();
  const cache = useRef<{
    venue: Venue;
    symbol: string;
    series: Series;
    paging: State["paging"];
    fresh: Map<Frame, number>;
  } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const api = endpoints(venue, symbol);
    const frames = key.split("|").slice(2) as Frame[];
    const topics = new Map(frames.map((f) => [api.topic(f), f]));
    let series: Series = {},
      errors: Frame[] = [];
    let socket: WebSocket | undefined,
      retry: number,
      ping: number,
      backoff = 1000;
    const last = new Map<Frame, number>();
    const pending = new Set<Frame>();
    let paging: State["paging"] = {};
    const fresh = new Map<Frame, number>();
    const prior = cache.current;
    if (prior?.venue === venue && prior.symbol === symbol) {
      for (const frame of frames) {
        const timestamp = prior.fresh.get(frame);
        if (timestamp === undefined) continue;
        series[frame] = prior.series[frame];
        fresh.set(frame, timestamp);
        if (prior.paging[frame] === "end") paging[frame] = "end";
      }
    }
    async function older(frame: Frame) {
      const first = series[frame]?.[0];
      if (
        !first ||
        signal.aborted ||
        paging[frame] === "busy" ||
        paging[frame] === "end"
      )
        return;
      paging = { ...paging, [frame]: "busy" };
      publish();
      try {
        const page = history(
          await read(api.history(frame, 500, first.time), signal),
        ).filter((b) => b.time < first.time);
        const combined = [...page, ...series[frame]!].slice(-5000);
        series = { ...series, [frame]: combined };
        paging = {
          ...paging,
          [frame]:
            page.length < 500 || combined.length >= 5000 ? "end" : undefined,
        };
      } catch {
        paging = { ...paging, [frame]: "error" };
      } finally {
        publish();
      }
    }
    const publish = () => {
      if (!signal.aborted)
        set({
          key,
          series,
          older,
          paging,
          errors,
          streaming: frames.every(
            (f) => Date.now() - (last.get(f) ?? 0) < 15000,
          ),
        });
    };
    async function load(frame: Frame) {
      if (pending.has(frame)) return;
      pending.add(frame);
      const started = Date.now();
      try {
        const bars = history(await read(api.history(frame), signal));
        if (!bars.length) throw Error();
        const latest = series[frame]?.at(-1);
        const prefix =
          series[frame]?.filter((b) => b.time < bars[0].time) ?? [];
        const restored = [...prefix, ...bars].slice(-5000);
        series = {
          ...series,
          [frame]:
            latest && (last.get(frame) ?? 0) >= started
              ? merge(restored, latest)
              : restored,
        };
        fresh.set(frame, Date.now());
        errors = errors.filter((f) => f !== frame);
      } catch {
        if (!errors.includes(frame)) errors = [...errors, frame];
      } finally {
        pending.delete(frame);
        publish();
      }
    }
    let reconnecting = false;
    function connect() {
      if (signal.aborted) return;
      const ws = new WebSocket(api.socket);
      socket = ws;
      ws.onopen = () => {
        const args = [...topics.keys()];
        if (api.bybit) {
          const limit = venue === "Bybit Spot" ? 10 : args.length;
          for (let i = 0; i < args.length; i += limit)
            ws.send(
              JSON.stringify({
                op: "subscribe",
                args: args.slice(i, i + limit),
              }),
            );
        } else
          ws.send(JSON.stringify({ method: "SUBSCRIBE", params: args, id: 1 }));
        if (api.bybit)
          ping = window.setInterval(() => {
            if (ws.readyState === 1) ws.send('{"op":"ping"}');
          }, 20000);
      };
      ws.onmessage = (e) => {
        if (signal.aborted) return;
        try {
          const { topic, candle } = live(e.data);
          const f = topics.get(topic);
          if (!f || !candle) return;
          backoff = 1000;
          if (reconnecting && !last.has(f) && series[f]?.length) void load(f);
          last.set(f, Date.now());
          if (fresh.has(f)) fresh.set(f, Date.now());
          series = { ...series, [f]: merge(series[f] ?? [], candle) };
          publish();
        } catch {
          /* Ignore malformed frames. */
        }
      };
      ws.onclose = () => {
        clearInterval(ping);
        reconnecting = true;
        last.clear();
        publish();
        if (!signal.aborted) {
          retry = window.setTimeout(connect, backoff);
          backoff = Math.min(backoff * 2, 30000);
        }
      };
    }
    if (fresh.size) queueMicrotask(publish);
    frames.forEach((frame) => {
      if (!fresh.has(frame) || Date.now() - fresh.get(frame)! >= 15000)
        void load(frame);
    });
    connect();
    const refresh = () => {
      if (!document.hidden)
        frames.forEach((f) => {
          if (errors.includes(f) || Date.now() - (last.get(f) ?? 0) > 15000)
            void load(f);
        });
    };
    const timer = window.setInterval(refresh, 15000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      cache.current = { venue, symbol, series, paging, fresh };
      controller.abort();
      clearInterval(timer);
      clearTimeout(retry);
      clearInterval(ping);
      socket?.close();
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [key, venue, symbol]);
  // Keep mounted charts and their zoom while the new subscription starts.
  return state?.key.startsWith(venue + "|" + symbol + "|") ? state : undefined;
}
