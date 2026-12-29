import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useMarketFeed } from "../useMarketFeed";

const t = Date.UTC(2026, 9, 1, 10);
const snapshot = { minute: t };
const ok = () => Response.json(snapshot, { headers: { "X-Refresh-In": "35000" } });
const request = vi.fn<typeof fetch>();
let visible = true;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(t + 95000);
  visible = true;
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => (visible ? "visible" : "hidden"));
  request.mockReset().mockImplementation(async () => ok());
  vi.stubGlobal("fetch", request);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
async function openFeed() {
  const view = renderHook(() => useMarketFeed("/api/orderflow/depth"));
  await act(async () => {});
  return view;
}
async function setVisible(value: boolean) {
  visible = value;
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
}
async function tick(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

it("reports the last tape state with incremental chart requests", async () => {
  request.mockResolvedValueOnce(Response.json({ ...snapshot, tapeEnabled: false }));
  const url = "/api/orderflow/depth?symbol=BTCUSDT";
  const merge = (_: typeof snapshot | undefined, update: typeof snapshot) => update;
  renderHook(() => useMarketFeed(url, merge));
  await act(async () => {});
  await tick(60_000);
  expect(request.mock.calls[1][0]).toBe(url + "&since=" + t + "&tape=0");
});

it("не показывает устаревшие данные после длительного отсутствия", async () => {
  const view = await openFeed();
  await setVisible(false);
  await tick(120_000);
  request.mockImplementationOnce(() => new Promise(() => {}));
  await setVisible(true);
  expect(view.result.current.data).toBeNull();
  expect(view.result.current.error).toBeUndefined();
});

it("не опрашивает скрытую вкладку и не повторяет ещё актуальный запрос", async () => {
  visible = false;
  const view = await openFeed();
  expect(request).not.toHaveBeenCalled();
  await setVisible(true);
  await setVisible(false);
  await setVisible(true);
  await tick(34_999);
  expect(request).toHaveBeenCalledTimes(1);
  await tick(1);
  expect(request).toHaveBeenCalledTimes(2);
  await setVisible(false);
  await tick(180_000);
  expect(request).toHaveBeenCalledTimes(2);
  await setVisible(true);
  expect(request).toHaveBeenCalledTimes(3);
  view.unmount();
  await tick(60_000);
  expect(request).toHaveBeenCalledTimes(3);
});

it("отменяет зависший запрос при скрытии и не показывает запоздалый результат", async () => {
  let finish!: (response: Response) => void;
  request.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const view = await openFeed();
  await tick(5_000);
  expect(request).toHaveBeenCalledTimes(1);
  await setVisible(false);
  expect(request.mock.calls[0][1]?.signal?.aborted).toBe(true);
  await act(async () => {
    finish(ok());
  });
  expect(view.result.current.data).toBeNull();
  await setVisible(true);
  expect(view.result.current.data).toEqual(snapshot);
});

it.each([401, 403])("при отзыве доступа %s очищает результаты и останавливает опрос", async (status) => {
  const view = await openFeed();
  request.mockResolvedValueOnce(new Response(null, { status }));
  await tick(35_000);
  expect(view.result.current.error).toBe("of.feed.denied");
  expect(view.result.current.data).toBeNull();
  await tick(200_000);
  expect(request).toHaveBeenCalledTimes(2);
});

it("после ошибок увеличивает задержку и восстанавливает опрос", async () => {
  request
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(new Response(null, { status: 503 }));
  const view = await openFeed();
  expect(view.result.current.error).toBe("of.feed.error");
  await tick(15_000);
  expect(request).toHaveBeenCalledTimes(2);
  await tick(29_999);
  expect(request).toHaveBeenCalledTimes(2);
  await tick(1);
  expect(view.result.current.data).toEqual(snapshot);
});

it("ждёт появления сети, отменяет запрос по тайм-ауту и восстанавливается", async () => {
  let online = false;
  vi.spyOn(navigator, "onLine", "get").mockImplementation(() => online);
  request.mockImplementationOnce(() => new Promise(() => {}));
  const view = await openFeed();
  await tick(120_000);
  expect(request).not.toHaveBeenCalled();
  online = true;
  await act(async () => {
    window.dispatchEvent(new Event("online"));
  });
  await tick(12_000);
  expect(request.mock.calls[0][1]?.signal?.aborted).toBe(true);
  expect(view.result.current.error).toBe("of.feed.timeout");
  await tick(15_000);
  expect(view.result.current.data).toEqual(snapshot);
});

it("при уходе со страницы останавливает незавершённый запрос", async () => {
  request.mockImplementationOnce(() => new Promise(() => {}));
  const view = await openFeed();
  view.unmount();
  expect(request.mock.calls[0][1]?.signal?.aborted).toBe(true);
  await tick(90_000);
  expect(request).toHaveBeenCalledTimes(1);
});
