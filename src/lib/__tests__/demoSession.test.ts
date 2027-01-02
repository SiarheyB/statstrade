import { expect, it, vi } from "vitest";
import { ensureDemoUser } from "../demoSession";

const mock = vi.hoisted(() => ({ seed: vi.fn(), update: vi.fn(), findFirst: vi.fn() }));
vi.mock("../db", () => ({ prisma: {
  user: { upsert: async () => ({ id: "shared" }) },
  exchangeAccount: { findFirst: mock.findFirst, update: mock.update },
} }));
vi.mock("../demo", () => ({ seedDemoData: mock.seed }));
vi.mock("../auth", () => ({}));

it("refreshes the shared demo once per day without changing its balance", async () => {
  const now = Date.parse("2027-01-02T10:00:00Z");
  const account = { id: "account", balanceAt: new Date(0) };
  mock.findFirst.mockResolvedValue(account);
  mock.update.mockImplementation(({ data }) => Object.assign(account, data));
  mock.seed.mockRejectedValueOnce(new Error("seed failed"));
  await expect(ensureDemoUser(now)).rejects.toThrow("seed failed");
  expect(mock.update).not.toHaveBeenCalled();
  await ensureDemoUser(now);
  await ensureDemoUser(now + 1000);
  expect(mock.seed).toHaveBeenCalledTimes(2);
  expect(mock.update).toHaveBeenCalledTimes(1);
  expect(mock.update).toHaveBeenCalledWith({ where: { id: "account" }, data: { balanceAt: new Date(now) } });
});
