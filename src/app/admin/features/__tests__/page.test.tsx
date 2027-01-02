import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import AdminFeaturesPage from "../page";

vi.mock("@/lib/i18n/server", async () => {
  const { translate } = await import("@/lib/i18n/core");
  return { getServerT: async () => ({ locale: "ru", t: (key: string) => translate("ru", key) }) };
});

vi.mock("@/components/admin/AdminFeaturesTabs", () => ({
  default: () => <div data-testid="admin-features-tabs">AdminFeaturesTabs</div>,
}));

describe("AdminFeaturesPage", () => {
  it("renders heading and AdminFeaturesTabs component", async () => {
    render(await AdminFeaturesPage());
    expect(screen.getByText("Прочие функции")).toBeInTheDocument();
    expect(screen.getByTestId("admin-features-tabs")).toBeInTheDocument();
  });
});
