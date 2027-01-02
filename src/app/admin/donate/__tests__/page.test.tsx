import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import AdminDonatePage from "../page";

vi.mock("@/lib/i18n/server", () => ({ getServerT: async () => ({ locale: "ru" }) }));

vi.mock("@/components/AdminDonate", () => ({
  default: () => <div data-testid="admin-donate">AdminDonate</div>,
}));

describe("AdminDonatePage", () => {
  it("renders heading and AdminDonate component", async () => {
    render(await AdminDonatePage());
    expect(screen.getByText("Кошельки для донатов")).toBeInTheDocument();
    expect(screen.getByTestId("admin-donate")).toBeInTheDocument();
  });
});
