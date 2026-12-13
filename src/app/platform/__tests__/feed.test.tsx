import { initial } from "../market";
import { act, renderHook, waitFor } from "@testing-library/react";
import { it, expect, vi, beforeEach, afterEach } from "vitest";
import { useFeed, useQuotes } from "../feed";

const streams: Socket[] = [];
class Socket {
  constructor() {
    streams.push(this);
  }
  send = vi.fn();
  onopen = () => {};
  onclose = () => {};
  onmessage = (_e: { data: string }) => {};
  close = vi.fn(() => this.onclose());
}
const request = vi.fn();
beforeEach(() => {
  streams.length = 0;
  vi.stubGlobal("WebSocket", Socket);
  vi.stubGlobal(
    "fetch",
    request
      .mockReset()
      .mockImplementation(
        async () =>
          new Response(JSON.stringify([[60000, 101, 102, 100, 101, 2]])),
      ),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
it("дедуплицирует интервалы, обновляется без второй загрузки и закрывает сокет", async () => {
  const hook = renderHook(() =>
    useFeed("Binance Spot", "ETHUSDT", ["1h", "1h"]),
  );
  await waitFor(() =>
    expect(hook.result.current?.series["1h"]).toHaveLength(1),
  );
  const ws = streams[0];
  ws.onopen();
  expect(JSON.parse(ws.send.mock.calls[0][0]).params).toEqual([
    "ethusdt@kline_1h",
  ]);
  act(() =>
    ws.onmessage({
      data: JSON.stringify({
        stream: "ethusdt@kline_1h",
        data: { k: { t: 60000, o: 101, h: 103, l: 100, c: 102, v: 4 } },
      }),
    }),
  );
  expect(hook.result.current?.streaming).toBe(true);
  expect(hook.result.current?.series["1h"]?.[0].close).toBe(102);
  expect(request).toHaveBeenCalledOnce();
  hook.unmount();
  expect(ws.close).toHaveBeenCalledOnce();
});
it("при обрыве повторяет подключение и при отсутствии потока запрашивает REST", async () => {
  vi.useFakeTimers();
  const hook = renderHook(() => useFeed("Binance Spot", "BTCUSDT", ["1m"]));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5);
  });
  act(() => streams[0].close());
  await act(async () => {
    await vi.advanceTimersByTimeAsync(15000);
  });
  expect(streams).toHaveLength(2);
  expect(request).toHaveBeenCalledTimes(2);
  hook.unmount();
  await vi.advanceTimersByTimeAsync(35000);
  expect(streams).toHaveLength(2);
  expect(request).toHaveBeenCalledTimes(2);
});
it("сбрасывает старые данные при смене инструмента и сообщает об ошибке биржи", async () => {
  const hook = renderHook(
    (pair: string) => useFeed("Binance Spot", pair, ["1m"]),
    { initialProps: "BTCUSDT" },
  );
  await waitFor(() =>
    expect(hook.result.current?.series["1m"]).toHaveLength(1),
  );
  request.mockResolvedValueOnce(new Response("", { status: 429 }));
  hook.rerender("ETHUSDT");
  expect(hook.result.current).toBeUndefined();
  await waitFor(() => expect(hook.result.current?.errors).toEqual(["1m"]));
  expect(streams[0].close).toHaveBeenCalledOnce();
  hook.unmount();
});
it("не переносит старые цены в скринер другой биржи", async () => {
  request.mockResolvedValueOnce(
    new Response(
      JSON.stringify([
        {
          symbol: "ETHUSDT",
          lastPrice: "123",
          openPrice: "110",
          quoteVolume: "500",
        },
      ]),
    ),
  );
  const hook = renderHook(
    (venue: "Binance Spot" | "Bybit Spot") => useQuotes(venue),
    { initialProps: "Binance Spot" as "Binance Spot" | "Bybit Spot" },
  );
  await waitFor(() => expect(hook.result.current?.list[0].price).toBe(123));
  hook.rerender("Bybit Spot");
  await waitFor(() => expect(hook.result.current?.failed).toBe(true));
  expect(hook.result.current?.list).toEqual([]);
  hook.unmount();
});
it.each(["Binance Spot", "Bybit Futures"] as const)(
  "добавляет историю %s один раз, сохраняя актуальную свечу",
  async (venue) => {
    const hook = renderHook(() => useFeed(venue, "BTCUSDT", ["1m"]));
    await waitFor(() =>
      expect(hook.result.current?.series["1m"]).toHaveLength(1),
    );
    request.mockResolvedValueOnce(new Response("", { status: 429 }));
    await act(async () => hook.result.current!.older("1m"));
    expect(hook.result.current!.paging["1m"]).toBe("error");
    request.mockResolvedValueOnce(
      new Response(
        JSON.stringify([
          [10000, 95, 96, 92, 93, 4],
          [60000, 101, 102, 100, 100, 1],
        ]),
      ),
    );
    await act(async () => {
      await Promise.all([
        hook.result.current!.older("1m"),
        hook.result.current!.older("1m"),
      ]);
    });
    expect(request).toHaveBeenCalledTimes(3);
    expect(request.mock.calls[2][0]).toContain(
      venue.startsWith("Bybit") ? "end=59999" : "endTime=59999",
    );
    expect(hook.result.current!.series["1m"]!.map((b) => b.close)).toEqual([
      93, 101,
    ]);
    expect(hook.result.current!.paging["1m"]).toBe("end");
    hook.unmount();
  },
);
it("keeps unchanged charts and older candles when switching a sibling interval", async () => {
  const hook = renderHook(
    (frame: "1h" | "4h") => useFeed("Binance Spot", "BTCUSDT", ["1m", frame]),
    { initialProps: "1h" as "1h" | "4h" },
  );
  await waitFor(() =>
    expect(hook.result.current?.series["1h"]).toHaveLength(1),
  );
  request.mockResolvedValueOnce(
    new Response(JSON.stringify([[10000, 95, 96, 92, 93, 4]])),
  );
  await act(async () => hook.result.current!.older("1m"));
  const bars = hook.result.current!.series["1m"];
  expect(bars).toHaveLength(2);
  hook.rerender("4h");
  await waitFor(() =>
    expect(hook.result.current?.series["4h"]).toHaveLength(1),
  );
  expect(request).toHaveBeenCalledTimes(4);
  expect(request.mock.calls[3][0]).toContain("interval=4h");
  expect(hook.result.current!.series["1m"]).toBe(bars);
  expect(hook.result.current!.paging["1m"]).toBe("end");
  expect(hook.result.current!.series["1h"]).toBeUndefined();
  hook.unmount();
});
it("разбивает подписку Bybit Spot для 16 окон на группы до 10 интервалов", async () => {
  const hook = renderHook(() =>
    useFeed("Bybit Spot", "BTCUSDT", initial.intervals),
  );
  await waitFor(() => expect(streams).toHaveLength(1));
  streams[0].onopen();
  const batches = streams[0].send.mock.calls.map(
    ([payload]) => JSON.parse(payload).args,
  );
  expect(batches.map((batch) => batch.length)).toEqual([10, 3]);
  expect(new Set(batches.flat()).size).toBe(13);
  hook.unmount();
});
