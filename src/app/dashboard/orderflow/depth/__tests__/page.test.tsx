import { act, render, screen, fireEvent } from "@testing-library/react";
import { vi, it, expect, beforeEach, afterEach } from "vitest";
import { translate } from "@/lib/i18n/core";
import { EXCHANGES, calculatePanel } from "@/lib/depth";
import Page from "../page";
vi.mock("@/lib/i18n/provider", () => ({
  useI18n: () => ({ locale: "ru", timezone: "UTC", t: translate.bind(null, "ru") }),
}));
const fetcher = vi.fn<typeof fetch>();
const t = 1800000000000;
beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  window.history.replaceState(null, "", "/dashboard/orderflow/depth?symbol=ETHUSDT");
  fetcher.mockReset().mockImplementation(async (url) => {
    const params = new URL(String(url), "http://localhost").searchParams;
    return Response.json({
      symbol: params.get("symbol"),
      interval: params.get("interval"),
      minute: t,
      profileAt: t,
      panels: EXCHANGES.map((exchange) => ({
        exchange,
        bars: calculatePanel([], exchange, "1h", t).map((b) => ({ ...b, price: [100, 102, 99, 101] })),
        profile: [],
      })),
    });
  });
  vi.stubGlobal("fetch", fetcher);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
it("loads two synchronized markets in one request, edits settings offline and refreshes incrementally", async () => {
  render(<Page />);
  await act(async () => {});
  expect(fetcher.mock.calls[0][0]).toBe("/api/orderflow/depth?symbol=ETHUSDT&interval=1h");
  expect(screen.getAllByRole("img", { name: /ETHUSDT.+Binance/ })).toHaveLength(2);
  expect(document.querySelector('a[href*="/anomalies"]')).toBeNull();
  expect(screen.getAllByText(/Нет данных стакана/)).toHaveLength(2);
  fireEvent.click(screen.getByRole("button", { name: "Настройки" }));
  fireEvent.change(screen.getByLabelText("Порог |Z|"), { target: { value: "4" } });
  fireEvent.click(screen.getByRole("button", { name: "Закрыть" }));
  expect(screen.getAllByText(/≥ 4/)).toHaveLength(2);
  expect(fetcher).toHaveBeenCalledTimes(1);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60000);
  });
  expect(fetcher.mock.calls[1][0]).toContain("&since=" + t);
  fireEvent.click(screen.getByRole("button", { name: "BTC" }));
  await act(async () => {});
  expect(fetcher.mock.calls[2][0]).toBe("/api/orderflow/depth?symbol=BTCUSDT&interval=1h");
  expect(screen.getAllByRole("img", { name: /BTCUSDT.+Binance/ })).toHaveLength(2);
});
it("shows the latest depth separately per market, with a lower bound at the last band", async () => {
  const load = fetcher.getMockImplementation()!;
  fetcher.mockImplementationOnce(async (url) => {
    const data = await (await load(url)).json();
    data.panels[0].coverage = [0, 800];
    data.panels[0].bars.at(-1).levels = Array(14).fill(10);
    return Response.json(data);
  });
  render(<Page />);
  await act(async () => {});
  expect(screen.getByText("Биды <0,01% · Аски ≥8,00%")).toBeVisible();
  fireEvent.click(screen.getAllByRole("button", { name: "Скрыть зоны" })[0]);
  expect(screen.queryByText(/Биды </)).toBeNull();
  expect(fetcher).toHaveBeenCalledTimes(1);
});
it("reclaims space from disabled studies on a direct link", async () => {
  const normal = await fetcher("/?symbol=BTCUSDT&interval=1h");
  fetcher.mockResolvedValueOnce(Response.json({...await normal.json(), tapeEnabled:false, imbalanceEnabled:false}));
  render(<Page />);
  await act(async () => {});
  expect(screen.queryByRole("button", {name:"Объём"})).toBeNull();
  expect(screen.queryByText(/Imbalance Heatmap/)).toBeNull();
  expect(screen.getAllByRole("img")).toHaveLength(2);
});

it("blocks the view and stops polling after access is revoked", async () => {
  fetcher.mockResolvedValueOnce(new Response(null, { status: 403 }));
  render(<Page />);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(180000);
  });
  expect(screen.getByRole("alert")).toBeVisible();
  expect(screen.queryAllByRole("img")).toHaveLength(0);
  expect(fetcher).toHaveBeenCalledTimes(1);
});
it("opens a linked interval and symbol directly without a default request", async () => {
  window.history.replaceState(null, "", "/dashboard/orderflow/depth?symbol=BTCUSDT&interval=1m");
  render(<Page />);
  await act(async () => {});
  expect(fetcher.mock.calls.map((c) => c[0])).toEqual(["/api/orderflow/depth?symbol=BTCUSDT&interval=1m"]);
});
it("synchronizes panel controls, keyboard and zoom without fetching or losing preferences", async () => {
  const page = render(<Page />);
  await act(async () => {});
  const button = (name: string) => screen.getAllByRole("button", { name })[0];
  fireEvent.click(button("На весь экран"));
  fireEvent.click(button("Профиль"));
  fireEvent.click(button("Объём"));
  fireEvent.click(button("Скрыть зоны"));
  fireEvent.click(screen.getAllByRole("checkbox")[0]);
  fireEvent.click(button("Настройки"));
  fireEvent.click(button("0–0.1"));
  fireEvent.keyDown(window, { key: "Escape" });
  fireEvent.click(button("30"));
  fireEvent.click(button("Назад"));
  expect(button("Вперёд")).toBeEnabled();
  fireEvent.keyDown(screen.getAllByRole("img")[0].parentElement!, { key: "ArrowLeft" });
  expect(page.container.querySelectorAll("time")).toHaveLength(2);
  expect(fetcher).toHaveBeenCalledTimes(1);
  page.unmount();
  render(<Page />);
  await act(async () => {});
  expect(screen.getAllByRole("button", { name: "Показать зоны" })).toHaveLength(2);
  expect(screen.getAllByRole("button", { name: "Объём", pressed: true })).toHaveLength(2);
  expect(screen.getAllByRole("checkbox", { checked: true })).toHaveLength(2);
});
it("expands a single exchange, remembers it and honors direct links without a second feed", async () => {
  const page = render(<Page />);
  await act(async () => {});
  const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
  click("Спот");
  expect(screen.getAllByRole("img")).toHaveLength(1);
  expect(screen.getByRole("img", { name: /Binance спот/ })).toBeVisible();
  expect(location.search).toContain("market=spot");
  click("Показать оба графика");
  expect(screen.getAllByRole("img")).toHaveLength(2);
  click("Развернуть график · ETHUSDT · Binance фьючерсы · 1h");
  expect(fetcher).toHaveBeenCalledTimes(1);
  page.unmount();
  window.history.replaceState(null, "", "/dashboard/orderflow/depth");
  const restored = render(<Page />);
  await act(async () => {});
  expect(screen.getByRole("img")).toHaveAccessibleName(/фьючерсы/);
  restored.unmount();
  window.history.replaceState(null, "", "/dashboard/orderflow/depth?market=spot");
  render(<Page />);
  await act(async () => {});
  expect(screen.getByRole("img")).toHaveAccessibleName(/спот/);
});
it("zooms both time scales locally, resets them, and keeps independent price scales", async () => {
  render(<Page />);
  await act(async () => {});
  const plots = screen.getAllByRole("img").map((el) => el.parentElement!);
  const preset = screen.getByRole("button", { name: "120" });
  fireEvent.wheel(plots[0], { clientX: 240, clientY: 120, deltaY: -100 });
  expect(preset).toHaveAttribute("aria-pressed", "false");
  fireEvent.doubleClick(plots[1], { clientX: 250, clientY: 687 });
  expect(preset).toHaveAttribute("aria-pressed", "true");
  fireEvent.wheel(plots[1], { clientX: 560, clientY: 120, deltaY: -90 });
  const auto = screen.getByRole("button", { name: "Вернуть автомасштаб цены" });
  expect(plots[1]).toContainElement(auto);
  expect(plots[0]).not.toContainElement(auto);
  expect(preset).toHaveAttribute("aria-pressed", "true");
  fireEvent.doubleClick(plots[1], { clientX: 560, clientY: 120 });
  expect(auto).not.toBeInTheDocument();
  fireEvent.keyDown(plots[0], { key: "+" });
  expect(preset).toHaveAttribute("aria-pressed", "false");
  fireEvent.click(screen.getByRole("button", { name: "Сбросить вид" }));
  expect(preset).toHaveAttribute("aria-pressed", "true");
  expect(fetcher).toHaveBeenCalledTimes(1);
});
it("measures bars with Shift on one depth chart without moving the other", async () => {
  render(<Page />);
  await act(async () => {});
  const plot = screen.getAllByRole("img")[0].parentElement!;
  vi.spyOn(plot, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 600, 700));
  fireEvent.pointerDown(plot, { clientX: 200, clientY: 130, shiftKey: true });
  fireEvent.pointerUp(plot, { clientX: 420, clientY: 90 });
  expect(screen.getByText(/^Бары: [1-9]/)).toBeVisible();
  expect(screen.getByRole("button", { name: "120" })).toHaveAttribute("aria-pressed", "true");
});

it("compresses the initial chart, handles two-pointer gestures and releases cancelled drags", async () => {
  render(<Page />);
  await act(async () => {});
  const plot = screen.getAllByRole("img")[0].parentElement!;
  const btn = (name: string) => screen.getByRole("button", { name });
  const pointer = (type: string, pointerId: number, x: number, y: number) => {
    const e = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y });
    Object.defineProperties(e, { pointerId: { value: pointerId }, pointerType: { value: "touch" } });
    fireEvent(plot, e);
  };
  expect(btn("Отдалить")).toBeEnabled();
  pointer("pointerdown", 1, 270, 690);
  pointer("pointermove", 1, 340, 690);
  pointer("pointerup", 1, 340, 690);
  expect(btn("120")).toHaveAttribute("aria-pressed", "false");
  fireEvent.click(btn("Сбросить вид"));
  pointer("pointerdown", 1, 200, 130);
  pointer("pointerdown", 2, 300, 130);
  pointer("pointermove", 2, 400, 130);
  expect(btn("60")).toHaveAttribute("aria-pressed", "true");
  pointer("pointerup", 2, 400, 130);
  pointer("pointermove", 1, 225, 172);
  expect(btn("Вернуть автомасштаб цены")).toBeVisible();
  pointer("pointercancel", 1, 225, 172);
  fireEvent.click(btn("Вернуть автомасштаб цены"));
  pointer("pointermove", 1, 215, 100);
  expect(screen.queryByRole("button", { name: "Вернуть автомасштаб цены" })).toBeNull();
  pointer("pointerdown", 1, 565, 160);
  pointer("pointermove", 1, 565, 110);
  pointer("pointerup", 1, 565, 110);
  expect(btn("Вернуть автомасштаб цены")).toBeVisible();
  fireEvent.click(btn("Скрыть нижние панели"));
  expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
  fireEvent.click(btn("Показать нижние панели"));
  expect(screen.getAllByRole("checkbox")).toHaveLength(2);
  expect(fetcher).toHaveBeenCalledTimes(1);
});
