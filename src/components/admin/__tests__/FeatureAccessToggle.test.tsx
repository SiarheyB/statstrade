import { afterEach, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import FeatureAccessToggle from "../FeatureAccessToggle";

afterEach(() => vi.unstubAllGlobals());

it("shares the settings request across switches and uses the updated PATCH response", async () => {
  const request = vi.fn(async (_url: string, init?: RequestInit) => Response.json({
    features: [
      { key: "news", label: "Новости", value: { enabled: init?.method !== "PATCH" } },
      { key: "econcal", label: "Календарь", value: { enabled: true } },
    ],
  }));
  vi.stubGlobal("fetch", request);
  render(<><FeatureAccessToggle featureKey="news" /><FeatureAccessToggle featureKey="econcal" /></>);
  const news = await screen.findByRole("checkbox", { name: "Новости" });
  expect(screen.getByRole("checkbox", { name: "Календарь" })).toBeChecked();
  expect(request).toHaveBeenCalledTimes(1);
  await userEvent.click(news);
  await waitFor(() => expect(news).not.toBeChecked());
  expect(request).toHaveBeenCalledTimes(2);
  expect(request).toHaveBeenLastCalledWith("/api/admin/features", expect.objectContaining({ method: "PATCH" }));
});
