import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { getEnabledExchangeMetas } from "@/lib/exchangeToggle";
import Home from "../page";
import { getLandingData } from "@/lib/landing";

vi.mock("next/navigation", () => ({
  redirect: vi.fn(() => {
    throw new Error("REDIRECT");
  }),
}));

vi.mock("@/lib/auth", () => ({
  getSession: vi.fn(),
}));

vi.mock("@/lib/exchangeToggle", () => ({
  getEnabledExchangeMetas: vi.fn(),
}));

vi.mock("@/lib/i18n/server", () => ({
  getServerT: async () => ({
    t: (k: string, vars?: Record<string, unknown>) =>
      vars ? `${k}:${JSON.stringify(vars)}` : k,
    locale: "ru",
  }),
  getLocale: async () => "ru",
  getTimezone: async () => "auto",
}));

// Рыночный блок (календарь + сигнал дня + новости) ходит в БД и фиды — здесь
// проверяется каркас лендинга, поэтому данные подменяем пустым срезом.
vi.mock("@/lib/landing", () => ({
  // CALENDAR_DAYS читает LandingCalendar — без него мок падает на импорте.
  CALENDAR_DAYS: 3,
  getLandingData: vi.fn(async () => ({
    generatedAt: Date.parse("2026-08-16T12:00:00Z"),
    stats: { setups: 9, symbols: 689, events: 5, news: 4 },
    events: [],
    signal: null,
    news: [],
  })),
}));

vi.mock("@/components/LocaleMenu", () => ({
  default: () => <div data-testid="locale-menu" />,
}));

vi.mock("@/components/ThemeToggle", () => ({
  default: () => <div data-testid="theme-toggle" />,
}));

describe("Home (landing page)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("redirects to /dashboard when a session exists", async () => {
    (getSession as any).mockResolvedValue({ email: "user@example.com" });

    await expect(Home()).rejects.toThrow("REDIRECT");
    expect(redirect).toHaveBeenCalledWith("/dashboard");
  });

  it("renders the landing page with exchange badge and features when there is no session", async () => {
    (getSession as any).mockResolvedValue(null);
    (getEnabledExchangeMetas as any).mockResolvedValue([
      { name: "Binance" },
      { name: "Bybit" },
      { name: "OKX" },
    ]);

    const ui = await Home();
    await act(async () => { render(ui); });

    expect(screen.getByText("TradeStats")).toBeInTheDocument();
    expect(screen.getByTestId("locale-menu")).toBeInTheDocument();
    expect(screen.getByText("landing.signIn")).toBeInTheDocument();
    expect(screen.getByText("landing.start")).toBeInTheDocument();
    // Блок «как это работает»: три колонки по циклу работы трейдера вместо
    // прежней сетки из девяти одинаковых плиток.
    expect(await screen.findByText("features.title")).toBeInTheDocument();
    expect(screen.getByText("features.before.title")).toBeInTheDocument();
    expect(screen.getByText("features.after.title")).toBeInTheDocument();
    expect(screen.getByText("features.always.title")).toBeInTheDocument();
    // Биржи перечислены строкой подключения, а не карточкой-фичей.
    expect(screen.getByText("Binance")).toBeInTheDocument();
  });

  it("shows sign-in and demo before market data is ready", async () => {
    vi.mocked(getSession).mockResolvedValue(null);
    vi.mocked(getEnabledExchangeMetas).mockResolvedValue([]);
    vi.mocked(getLandingData).mockReturnValueOnce(new Promise(() => {}));
    const ui = await Home();
    await act(async () => { render(ui); });
    expect(screen.getByText("landing.signIn")).toBeInTheDocument();
    expect(screen.getByText("landing.nav.demo")).toBeInTheDocument();
    expect(screen.queryByText("features.title")).toBeNull();
  });

  it("falls back to the static exchange list when getEnabledExchangeMetas rejects", async () => {
    (getSession as any).mockResolvedValue(null);
    (getEnabledExchangeMetas as any).mockRejectedValue(new Error("db down"));

    const ui = await Home();
    await act(async () => { render(ui); });

    expect(await screen.findByText("Binance")).toBeInTheDocument();
  });
});
