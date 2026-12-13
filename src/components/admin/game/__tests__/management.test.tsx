import { it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, fireEvent, screen, waitFor } from "@testing-library/react";
import GameOverview from "../GameOverview";
import GameBots from "../GameBots";
const request = vi.fn();
const answer = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status });
const bot = {
  id: "a",
  nickname: "Trader",
  persona: "main",
  style: "day",
  equity: 1100,
  peakEquity: 1200,
  cash: 400,
  skillPct: 60,
  riskPct: 70,
  aiPct: 15,
  voice: null,
  active: true,
  plan: "plan",
  lastActAt: Date.now() - 400000,
  positions: [
    {
      id: "p",
      symbol: "NXTK",
      side: "long",
      qty: 4,
      entryPrice: 102,
      price: 108,
      pnlPct: 6,
      reason: "test",
      openedAt: Date.now(),
    },
  ],
};
beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    request.mockReset().mockImplementation(async () => answer({ bots: [bot] })),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const click = (text: string) => fireEvent.click(screen.getByText(text));
it("restores the bot after a failed patch and allows retry", async () => {
  request.mockRejectedValueOnce(Error("offline"));
  render(<GameBots />);
  await screen.findByText("Не удалось загрузить ботов");
  click("Обновить");
  await screen.findByText("Trader");
  expect(screen.getByText(/NXTK/)).toBeVisible();
  const active = screen.getByRole("checkbox");
  request.mockRejectedValueOnce(Error("offline"));
  fireEvent.click(active);
  await screen.findByText("Не удалось сохранить");
  expect(active).toBeChecked();
  fireEvent.click(active);
  await waitFor(() => expect(active).toBeEnabled());
  expect(active).not.toBeChecked();
  const slider = screen.getAllByRole("slider")[0];
  fireEvent.pointerUp(slider);
  expect(request).toHaveBeenCalledTimes(4);
  fireEvent.change(slider, { target: { value: "80" } });
  fireEvent.keyUp(slider, { key: "ArrowRight" });
  await waitFor(() => expect(slider).toBeEnabled());
  expect(JSON.parse(request.mock.calls[4][1].body)).toEqual({
    id: "a",
    skillPct: 80,
  });
});
it("handles create and delete failures without losing the list or draft", async () => {
  render(<GameBots />);
  await screen.findByText("Trader");
  click("Новый бот");
  const name = screen.getByPlaceholderText(/увидят/);
  fireEvent.change(name, { target: { value: "Max" } });
  request.mockResolvedValueOnce(answer({ error: "Занято" }, 400));
  click("Создать");
  await screen.findByText("Занято");
  expect(name).toHaveValue("Max");
  request
    .mockResolvedValueOnce(answer({ ok: true }))
    .mockResolvedValueOnce(
      answer({ bots: [{ ...bot, nickname: "Max", positions: [] }] }),
    );
  click("Создать");
  await screen.findByText("Max");
  vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValue(true);
  const del = screen.getByTitle("Удалить бота");
  fireEvent.click(del);
  expect(request).toHaveBeenCalledTimes(4);
  request.mockRejectedValueOnce(Error("offline"));
  fireEvent.click(del);
  await screen.findByText("Не удалось удалить бота");
  expect(screen.getByText("Max")).toBeVisible();
  fireEvent.click(del);
  expect(await screen.findByText("Ботов пока нет.")).toBeVisible();
});
it("reports results and network errors for each world management command", async () => {
  render(
    <GameOverview
      stats={{
        players: {
          total: 2,
          activeDay: 1,
          activeWeek: 2,
          avgEquity: 55,
          maxEquity: 60,
          totalEquity: 110,
          avgReliability: 85,
          avgLevel: 2,
          contractsPassed: 2,
          bestContractPct: 10,
          byStyle: [{ style: "day", count: 2 }],
          byRank: [{ rank: "junior", count: 2 }],
        },
        market: {
          seed: "test",
          startedAt: new Date().toISOString(),
          candles: 230,
          news: 4,
          assetsTotal: 5,
          assetsGenerated: 2,
          daysGenerated: 2,
        },
        loans: {
          total: 1,
          volume: 50,
          byStatus: [{ status: "active", count: 1, amount: 50 }],
        },
        top: [],
        funds: [
          {
            name: "Team",
            capital: 100,
            feePct: 5,
            owner: "Max",
            members: 2,
            createdAt: new Date().toISOString(),
          },
        ],
        worldEventsWeek: 1,
        bots: { count: 2, available: 4, aiConfigured: false },
        chat: [],
      }}
    />,
  );
  expect(screen.getByText("Team")).toBeVisible();
  for (const [label, action, data, result] of [
    ["Завести недостающих", "spawnBots", { created: 2 }, /Заведено ботов: 2/],
    ["Убрать всех", "removeBots", { removed: 4 }, /Убрано ботов: 4/],
    [
      "Пересобрать рынок",
      "rebuildMarket",
      { removedCandles: 230, removedNews: 4 },
      /Удалено свечей: 230/,
    ],
    [
      "Пересоздать банк",
      "resetBank",
      { capital: 100, totalShares: 500 },
      /Банк создан заново/,
    ],
  ] as const) {
    request.mockResolvedValueOnce(answer(data));
    click(label);
    await screen.findByText(result);
    expect(JSON.parse(request.mock.calls.at(-1)![1].body)).toEqual({ action });
  }
  request.mockRejectedValueOnce(Error("offline"));
  click("Пересоздать банк");
  await screen.findByText("Не удалось пересоздать банк");
});
