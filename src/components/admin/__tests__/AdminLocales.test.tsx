import { afterEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { translate } from "@/lib/i18n/core";
import AdminCollectorTabs from "../AdminCollectorTabs";
import AdminExchanges from "@/components/AdminExchanges";
import AdminSupport from "@/components/AdminSupport";
import AdminDonate from "@/components/AdminDonate";
import AdminErrors from "@/components/AdminErrors";
import LogsPage from "@/app/admin/logs/page";
import { adminError, adminLabel } from "../adminLabels";

vi.mock("@/lib/i18n/provider", () => ({
  useI18n: () => ({ locale: "en", t: (key: string, vars?: Record<string, string>) => translate("en", key, vars) }),
}));

afterEach(() => vi.unstubAllGlobals());

it("translates known enums and server errors without rewriting unknown identifiers", () => {
  expect(adminLabel("ru", "syncing")).toBe("Синхронизация");
  expect(adminLabel("ru", "mobile")).toBe("Телефон");
  expect(adminLabel("en", "mobile")).toBe("mobile");
  expect(adminLabel("ru", "custom")).toBe("custom");
  expect(adminError("en", "Нужен файл .ex5", "Error")).toBe("Choose an .ex5 file");
  expect(adminError("ru", "Failed to fetch", "Ошибка")).toBe("Ошибка сети");
});

it("renders an unavailable collector and can still open settings and access", async () => {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url === "/api/admin/collector") return Response.json({}, { status: 503 });
    if (url === "/api/admin/features") return Response.json({
      features: [{ key: "orderflow", label: "Карта ордеров", description: "Доступ", value: { enabled: true } }],
    });
    if (url.endsWith("/config")) return Response.json({
      items: [{ symbol: "ETHUSDT", market: "spot", minCoins: 2, compactDefault: true }],
    });
    return Response.json({ oldest: null, newest: null });
  }));
  const { container } = render(<AdminCollectorTabs />);
  expect(await screen.findByRole("alert")).toHaveTextContent("HTTP 503");
  fireEvent.click(screen.getByText("Settings"));
  expect(await screen.findByLabelText("Symbol")).toHaveValue("ETHUSDT");
  expect(screen.getByText("Delete all candles")).toBeVisible();
  expect(container.textContent).not.toMatch(/[а-яё]/i);
  fireEvent.click(screen.getByText("Access"));
  expect(await screen.findByRole("checkbox")).toBeChecked();
  expect(screen.getByText("Section access")).toBeVisible();
  expect(container.textContent).not.toMatch(/[а-яё]/i);
});

it("keeps an exchange guide intact in the English editor", async () => {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(url.endsWith("guides")
    ? { guides: { binance: "Текст администратора" } }
    : { exchanges: [{ id: "binance", name: "Binance", enabled: true, supportsDemo: true }] })));
  render(<AdminExchanges />);
  fireEvent.click(await screen.findByRole("button", { name: "API · Binance" }));
  expect(screen.getByPlaceholderText("Guide text…")).toHaveValue("Текст администратора");
  expect(screen.getByText("Save guide")).toBeDisabled();
});

it("preserves ticket subjects and messages while translating status", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({
    tickets: [{ id: "1", status: "closed", subject: "Вопрос", lastMessage: "Ответ", lastAuthorRole: "admin", lastMessageAt: "2027-01-02T00:00:00Z" }],
  })));
  render(<AdminSupport />);
  expect(await screen.findByText("Closed")).toBeVisible();
  expect(screen.getByText("Вопрос")).toBeVisible();
  expect(screen.getByText(/You: Ответ/)).toBeVisible();
});

it("translates log controls, preserves the message and cancels deletion without a request", async () => {
  const request = vi.fn(async () => Response.json({
    total: 1,
    data: [{ id: "1", level: "warn", module: "test", message: "Текст журнала", timestamp: "2027-01-02T00:00:00Z" }],
  }));
  vi.stubGlobal("fetch", request);
  render(<LogsPage />);
  expect(await screen.findByText("Log filters")).toBeVisible();
  expect(screen.getByText("Текст журнала")).toBeVisible();
  fireEvent.click(screen.getByText("Clear all"));
  expect(screen.getByText("Clear all logs")).toBeVisible();
  fireEvent.click(screen.getByText("Cancel"));
  expect(request).toHaveBeenCalledTimes(1);
});

it.each([
  [AdminDonate, "Could not load wallets."],
  [AdminSupport, "Could not load tickets."],
  [AdminErrors, "Could not load the error log."],
  [AdminExchanges, "Could not load exchanges."],
] as const)("shows a localized failure instead of an empty list for %s", async (Component, message) => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({}, { status: 500 })));
  render(<Component />);
  expect(await screen.findByRole("alert")).toHaveTextContent(message);
});
