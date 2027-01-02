import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { translate, type Locale } from "@/lib/i18n/core";
import { apiMessage } from "@/lib/i18n/apiMessage";
import CalendarPage from "../calendar/page";
import { chartLabels, holdingLabels } from "../chartLabels";
import TradeSettingsPage from "../settings/trades/page";
import PlaybooksPage from "../playbooks/page";
import AdvisorView from "../advisor/AdvisorView";

let locale: Locale = "en";
vi.mock("@/lib/i18n/provider", () => ({
  useI18n: () => ({ locale, timezone: "auto", t: translate.bind(null, locale) }),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  locale = "en";
});

function withSettings(patternOptions = ["Пробой", "My custom tag"]) {
  const settings = {
    patternOptions,
    entryTypeOptions: ["Агрессивный"],
    entryPointOptions: ["Ретест"],
    mistakeOptions: ["Ранний вход"],
  };
  const writes: unknown[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body && JSON.parse(String(init.body));
    if (init?.method === "PUT") writes.push(body);
    if (url === "/api/settings") return Response.json(settings);
    if (url === "/api/playbooks") return Response.json({
      playbooks: [],
      playbook: { id: "stored", ...body },
      stats: [{ pattern: "Пробой", entryPoint: "Ретест", trades: 2, winRate: 50, netPnl: 64 }],
    });
    return Response.json({ value: { enabled: true, maxPerUser: 20 } });
  }));
  return { settings, writes };
}

describe("Dashboard translations with data", () => {
  it("translates preset labels in place and preserves saved tag values", async () => {
    const { settings, writes } = withSettings();
    const { rerender } = render(<TradeSettingsPage />);
    expect(await screen.findByText("Breakout")).toBeVisible();
    for (const tag of ["Retest", "Early entry", "Aggressive", "My custom tag"]) {
      expect(screen.getByText(tag)).toBeVisible();
    }
    locale = "ru";
    rerender(<TradeSettingsPage />);
    expect(screen.getByText("Пробой")).toBeVisible();
    expect(screen.getByText("My custom tag")).toBeVisible();
    locale = "en";
    rerender(<TradeSettingsPage />);
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() => expect(writes).toEqual([settings]));
  });

  it("matches an English playbook to the stored pattern and its statistics", async () => {
    const { writes } = withSettings();
    render(<PlaybooksPage />);
    const option = await screen.findByRole("option", { name: "Retest" });
    expect(option).toHaveValue("Ретест");
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "Ретест" } });
    fireEvent.change(screen.getByPlaceholderText(translate("en", "playbooks.newPlaceholder")), { target: { value: "Breakout" } });
    fireEvent.click(screen.getByText(translate("en", "playbooks.add")));
    expect(await screen.findByText("+64.00 $")).toBeVisible();
    fireEvent.click(screen.getByText(translate("en", "playbooks.save")));
    await waitFor(() => expect(screen.queryByRole("status")).not.toBeInTheDocument());
    expect(writes).toEqual([{ name: "Пробой", entryPoint: "Ретест", rules: "" }]);
  });

  it("keeps the original keys while translating the axes", () => {
    const bucket = (label: string, key = label) => ({ label, key, trades: 2, winRate: 50, netPnl: 64 });
    expect(chartLabels([bucket("Пробой")], "annotation", "en")[0]).toMatchObject({ label: "Breakout", key: "Пробой" });
    expect(chartLabels([bucket("Пн", "1")], "dow", "en")[0].label).toBe("Mon");
    expect(chartLabels([bucket("Янв", "2026-01")], "month", "en")[0].label).toBe("Jan 2026");
    expect(chartLabels([bucket("London/NY")], "session", "ru")[0].label).toBe("Лондон / Нью-Йорк");
    expect(holdingLabels([{ label: "1–4h", count: 2, tone: "neutral" }], "ru")[0].label).toBe("1–4 ч");
  });

  it("translates the demo account but preserves the value sent to the server", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      calls.push(url);
      return Response.json({ days: [], latest: null, accounts: [
        { id: "demo-account", label: "Демо-счёт", exchange: "demo" },
        { id: "custom-account", label: "Ретест", exchange: "bybit" },
      ] });
    }));
    render(<CalendarPage />);
    fireEvent.click(await screen.findByRole("button", { name: translate("en", "dash.allAccounts") }));
    expect(await screen.findByRole("option", { name: /Ретест/ })).toBeVisible();
    fireEvent.click(screen.getByRole("option", { name: /Demo account/ }));
    await waitFor(() => expect(calls.at(-1)).toContain("accountId=demo-account"));
  });

  it("localizes known errors and preserves unrecognized exchange diagnostics", () => {
    expect(apiMessage("Нет данных по этому символу/бирже", "en")).toBe("No data for this symbol on this exchange.");
    expect(apiMessage("Неверный текущий пароль", "en")).toBe("Incorrect current password.");
    expect(apiMessage("Начало периода позже его конца", "en")).toContain("start date");
    expect(apiMessage("Достигнут лимит активных ссылок (7).", "en")).toContain("7 active links");
    expect(apiMessage("Network error", "ru")).toBe("Ошибка сети");
    expect(apiMessage("alreadyGrouped", "ru")).toBe("Одна из позиций уже объединена.");
    expect(apiMessage("Vendor error 309", "ru")).toBe("Vendor error 309");
  });

  it("uses the chosen language for advisor instructions and screenshot captions", () => {
    const { rerender, container } = render(<AdvisorView canDownload version="2.0" />);
    expect(container.textContent).not.toMatch(/[а-яё]/i);
    expect(screen.getByAltText(/^ORDER tab/)).toBeVisible();
    locale = "ru";
    rerender(<AdvisorView canDownload={false} version="2.0" />);
    expect(screen.getByAltText(/^Вкладка ОРДЕР/)).toBeVisible();
    expect(screen.getByText("К обзору")).toHaveAttribute("href", "/dashboard");
  });
});
