import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import AdminAnnouncementsPage from "../page";

vi.mock("@/lib/i18n/server", async () => {
  const { translate } = await import("@/lib/i18n/core");
  return { getServerT: async () => ({ locale: "ru", t: (key: string) => translate("ru", key) }) };
});

vi.mock("@/components/AdminAnnouncements", () => ({
  default: () => <div data-testid="admin-announcements">AdminAnnouncements</div>,
}));

describe("AdminAnnouncementsPage", () => {
  it("renders heading and AdminAnnouncements component", async () => {
    render(await AdminAnnouncementsPage());
    expect(screen.getByText("Объявления")).toBeInTheDocument();
    expect(screen.getByTestId("admin-announcements")).toBeInTheDocument();
  });
});
