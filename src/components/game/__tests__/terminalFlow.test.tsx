import { afterEach, beforeEach, it, expect, vi } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  cleanup,
} from "@testing-library/react";
import { useGameStore } from "@/store/gameStore";
import { DEFAULT_TUNING } from "@/engine/entities/tuning";
import GameTerminal from "../GameTerminal";
import BankPanel from "../BankPanel";
import MyBankPanel from "../MyBankPanel";
import WorldPanel from "../WorldPanel";
import PriceChart from "../PriceChart";
import type { WorldState } from "@/lib/game/worldClient";

vi.mock("@/lib/i18n/provider", () => ({
  useI18n: () => ({ t: (k: string) => k, locale: "ru", timezone: "auto" }),
}));
vi.mock("@/components/ThemeProvider", () => ({
  useTheme: () => ({ theme: "dark" }),
}));
const original = useGameStore.getState();
const request = vi.fn();
const now = Date.now();
const me = {
  fundName: null,
  level: 1,
  id: "me",
  nickname: "Trader1",
  rankKey: "rookie",
  prestige: 100,
  equity: 10000,
  contractsPassed: 2,
  reliability: 90,
  pendingPayout: 0,
  isPublic: true,
  fundId: null,
  creditLimit: 5000,
  fundShare: 0,
};
const loan = {
  id: "l1",
  amount: 100,
  interestPct: 10,
  dueGameDay: 20,
  status: "active",
};
const fund = {
  id: "f1",
  name: "Team",
  motto: "Test",
  owner: { nickname: "Owner" },
  capital: 1000,
  feePct: 5,
  createdAt: new Date(now).toISOString(),
  members: [me],
  memberCount: 1,
  totalEquity: 10000,
  power: 1000,
};
const world: WorldState = {
  me,
  leaderboard: [
    {
      ...me,
      activeStyle: "day",
      bestContractPct: 10,
      lastSyncAt: new Date(now).toISOString(),
      fund: null,
    },
  ],
  funds: [fund],
  myFund: null,
  feed: [
    {
      id: "event",
      createdAt: new Date(now).toISOString(),
      kind: "fund_created",
      payload: { nickname: "Nick", name: "Team" },
    },
  ],
  loans: {
    offers: [
      {
        ...loan,
        createdAt: new Date(now).toISOString(),
        lender: { id: "other", nickname: "Banker", reliability: 90 },
      },
    ],
    mine: [loan],
    given: [loan],
  },
};
const bank = {
  bank: {
    capital: 100000,
    lentOut: 600,
    bondsIssued: 100,
    interestEarned: 5,
    lossesTaken: 0,
    capacity: 80000,
    bookValuePerShare: 10,
    sharesAvailable: 100,
    totalShares: 200,
    foundedAt: now,
  },
  credit: {
    score: 82,
    band: "A",
    currentDebt: 500,
    unsecuredLimit: 1500,
    unsecuredRate: 8,
    securedRate: 5,
  },
  loans: [
    {
      id: "l1",
      principal: 500,
      ratePct: 8,
      dueAt: now + 100000,
      due: 512,
      collateralItem: null,
    },
  ],
  bonds: [
    {
      id: "b1",
      amount: 800,
      couponPct: 6,
      maturesAt: now,
      payout: 810,
      matured: true,
    },
  ],
  shares: { owned: 10, avgPrice: 20 },
  depositTerms: [7, 30, 90],
  depositRatePct: 6,
  tickers: { share: "STK_GAMEBANK", bond: "BND_GAMEBANK" },
  repossessed: [
    {
      id: "lot",
      itemId: "life_car",
      price: 500,
      shopPrice: 900,
      auctionEndsAt: now + 100000,
      highestBid: 550,
      minNextBid: 600,
    },
  ],
};
const charter = {
  deposit: 1000,
  prestige: 1,
  contracts: 2,
  reliability: 60,
  ageDays: 2,
};
const userbank = {
  bank: null,
  charter,
  requirements: {
    ...charter,
    meets: {
      deposit: true,
      prestige: true,
      contracts: true,
      reliability: true,
      age: true,
    },
    ready: true,
    slotsLeft: 1,
    equity: 10000,
  },
};
const candles = Array.from({ length: 300 }, (_, i) => ({
  t: now - (300 - i) * 300000,
  o: 99 + (i % 3),
  h: 103,
  l: 98,
  c: 100 + (i % 3),
  v: 100 + i,
}));
const response = (body: unknown) => new Response(JSON.stringify(body));
const click = (text: string) => fireEvent.click(screen.getByText(text));
beforeEach(() => {
  localStorage.clear();
  useGameStore.setState({
    ...original,
    status: "ready",
    onboardingDone: true,
    disclaimerSeen: true,
    init: vi.fn(),
    startTicking: vi.fn(),
    stopTicking: vi.fn(),
    persistNow: vi.fn(),
    syncWorld: vi.fn(),
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  );
  vi.stubGlobal(
    "fetch",
    request.mockReset().mockImplementation(async (url: string) => {
      if (url.includes("/listing"))
        return response({ listings: [], requirements: null, myFundId: null });
      if (url.includes("/candles")) return response({ candles });
      if (url.includes("/world")) return response(world);
      if (url.includes("/bank?")) return response(bank);
      if (url.includes("/userbank")) return response(userbank);
      return response({});
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useGameStore.setState(original, true);
});
it("navigates the live game, persists the selected tab and stops the clock on unmount", async () => {
  const ui = render(
    <GameTerminal tuning={DEFAULT_TUNING} playerName="Trader1" />,
  );
  expect(useGameStore.getState().startTicking).toHaveBeenCalledOnce();
  for (const tab of [
    "portfolio",
    "news",
    "shop",
    "career",
    "world",
    "terminal",
  ]) {
    click("game.tab." + tab);
    if (tab === "shop") {
      const categories = screen.getAllByText(/^game.shop.category\./);
      expect(categories.length).toBeGreaterThan(1);
      for (const c of categories) fireEvent.click(c);
    }
    if (tab === "career") {
      for (const key of [
        "contracts",
        "skills",
        "bots",
        "achievements",
        "job",
        "office",
      ]) {
        click("game.career.section." + key);
        expect(
          screen.getByText("game.career.section." + key).closest("button"),
        ).toHaveClass("bg-accent");
      }
    }
    if (tab === "world")
      expect(await screen.findByText("game.world.nickname")).toBeVisible();
    expect(screen.getByText("game.tab." + tab).closest("button")).toHaveClass(
      "bg-accent",
    );
  }
  fireEvent(window, new Event("beforeunload"));
  expect(useGameStore.getState().persistNow).toHaveBeenCalled();
  ui.unmount();
  expect(useGameStore.getState().stopTicking).toHaveBeenCalledOnce();
});
it("recovers from an unavailable world and loads ranking, loans, funds and activity", async () => {
  request.mockRejectedValueOnce(new Error("offline"));
  render(
    <WorldPanel
      currentAssetId="test"
      currentSymbol="TEST"
      drawings={[]}
      onOpenIdea={vi.fn()}
    />,
  );
  expect(await screen.findByRole("alert")).toHaveTextContent("common.error");
  click("game.world.refresh");
  await screen.findByText("game.world.nickname");
  click("game.world.rankingTab.funds");
  expect(screen.getByText("Team")).toBeVisible();
  click("game.world.section.loans");
  expect(screen.getByText("game.world.repay")).toBeVisible();
  click("game.world.section.funds");
  expect(screen.getByText("game.world.create")).toBeDisabled();
  click("game.world.section.feed");
  expect(screen.getByText("game.world.feedTitle")).toBeVisible();
  for (const key of ["copy", "strategies", "chat", "bank"]) {
    click("game.world.section." + key);
    await waitFor(() =>
      expect(screen.queryByText("game.world.loading")).toBeNull(),
    );
  }
  expect(await screen.findByText("game.bank.title")).toBeVisible();
});
it("does not reload bank data on equity ticks, but refreshes on bankruptcy and supports retry", async () => {
  request.mockRejectedValueOnce(new Error("network"));
  render(<BankPanel />);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "game.bank.failed",
  );
  click("game.world.refresh");
  await screen.findByText("game.bank.title");
  for (let i = 1; i <= 5; i++)
    act(() =>
      useGameStore.setState(({ game }) => ({
        game: { ...game, account: { ...game.account, equity: 10000 + i } },
      })),
    );
  expect(request).toHaveBeenCalledTimes(2);
  act(() =>
    useGameStore.setState(({ game }) => ({
      game: { ...game, career: { ...game.career, bankruptcies: 3 } },
    })),
  );
  expect(request).toHaveBeenCalledTimes(3);
  expect(request.mock.calls.at(-1)?.[0]).toContain("bankruptcies=3");
  await act(async () => {});
  for (const [section, key] of [
    ["bonds", "redeem"],
    ["shares", "sell"],
    ["auction", "placeBid"],
  ]) {
    click("game.bank.section." + section);
    expect(screen.getByText("game.bank." + key)).toBeVisible();
  }
  click("game.bank.section.mine");
  expect(await screen.findByText("game.userbank.foundAction")).toBeVisible();
});
it("shows issued bank shares after retrying a failed request", async () => {
  request
    .mockResolvedValueOnce(new Response("", { status: 503 }))
    .mockResolvedValueOnce(
      response({
        ...userbank,
        bank: {
          name: "North",
          capital: 2000,
          bondsIssued: 500,
          createdAt: now,
          papers: [
            {
              kind: "share",
              assetId: "a",
              ticker: "NX",
              name: "North stock",
              total: 1000,
              sold: 40,
              price: 50,
            },
          ],
        },
      }),
    );
  render(<MyBankPanel />);
  await screen.findByRole("alert");
  click("game.world.refresh");
  expect(await screen.findByText("NX")).toBeVisible();
});
it("draws, pans and zooms without reallocating the canvas on each pointer event", async () => {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(960);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(500);
  const width = vi.spyOn(HTMLCanvasElement.prototype, "width", "set");
  const add = vi.fn(),
    remove = vi.fn();
  const props = {
    assetId: "test",
    symbol: "TEST",
    currentPrice: 100,
    assetClass: "crypto" as const,
    style: "day",
    onAddDrawing: add,
    onRemoveDrawing: remove,
  };
  const ui = render(<PriceChart {...props} drawings={[]} />);
  await waitFor(() => expect(request).toHaveBeenCalled());
  await act(async () => {});
  const canvas = ui.container.querySelector("canvas")!;
  expect(canvas.width).toBe(960);
  const mouse = (clientX: number, clientY: number) => ({
    clientX,
    clientY,
    button: 0,
  });
  width.mockClear();
  for (const [x, y] of [
    [121, 120],
    [930, 150],
    [80, 490],
  ]) {
    fireEvent.mouseDown(canvas, mouse(x, y));
    fireEvent.mouseMove(canvas, mouse(x + 15, y - 20));
    fireEvent.mouseUp(window);
    fireEvent.wheel(canvas, { ...mouse(x, y), deltaY: 120 });
  }
  fireEvent.doubleClick(canvas, mouse(100, 50));
  expect(width).not.toHaveBeenCalled();
  for (const name of ["ma", "rsi", "volume"])
    click("game.chart.indicator." + name);
  for (const key of ["zoomIn", "zoomOut", "resetHint"])
    fireEvent.click(screen.getByTitle("game.chart." + key));
  fireEvent.click(screen.getByLabelText("game.chart.magnet"));
  for (const tool of ["level", "trend", "ray", "rect", "vline"]) {
    fireEvent.click(screen.getByLabelText("game.chart.tool." + tool));
    fireEvent.mouseDown(canvas, mouse(300, 120));
    fireEvent.mouseMove(canvas, mouse(425, 190));
    fireEvent.mouseUp(window);
    expect(add).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: tool }),
    );
    ui.rerender(
      <PriceChart {...props} drawings={add.mock.calls.map((c) => c[0])} />,
    );
  }
  fireEvent.mouseLeave(canvas);
  click("15м");
  await waitFor(() =>
    expect(request.mock.calls.some((c) => c[0].includes("tf=15m"))).toBe(true),
  );
});
