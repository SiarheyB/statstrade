import { beforeEach, expect, it, vi } from "vitest";
import { GET, PUT } from "../../api/platform/settings/route";
import Platform from "../page";
import { initial } from "../market";

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  feature: vi.fn(),
  db: { findUnique: vi.fn(), createMany: vi.fn(), updateMany: vi.fn() },
}));
vi.mock("@/lib/admin", () => ({
  isAdminEmail: (email: string) => email === "admin@example.invalid",
}));
vi.mock("@/lib/auth", () => ({ getSession: mocks.session }));
vi.mock("@/lib/db", () => ({
  prisma: {
    platformSettings: mocks.db,
    featureConfig: { findMany: mocks.feature },
  },
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw Error(url);
  },
}));
vi.mock("../AccountTerminal", () => ({ default: () => null }));
const settings = { owner: "account-A", revision: 0, state: initial };
const save = (data: unknown) =>
  PUT(
    new Request("http://localhost/api/platform/settings", {
      method: "PUT",
      body: JSON.stringify(data),
      headers: { "Content-Type": "application/json" },
    }),
  );
beforeEach(() => {
  vi.clearAllMocks();
  mocks.feature.mockResolvedValue([]);
  mocks.session.mockResolvedValue({ userId: settings.owner });
});
it.each([
  [null, "/login?next=/platform"],
  [{ demo: true, userId: "guest" }, "/dashboard"],
] as const)(
  "закрывает страницу и настройки для %j",
  async (session, target) => {
    mocks.session.mockResolvedValue(session);
    await expect(Platform()).rejects.toThrow(target);
    expect((await GET()).status).toBe(401);
    expect((await save(settings)).status).toBe(401);
    expect(mocks.db.findUnique).not.toHaveBeenCalled();
    expect(mocks.db.createMany).not.toHaveBeenCalled();
  },
);
it("загружает настройки из текущего аккаунта", async () => {
  mocks.db.findUnique.mockResolvedValue({
    state: { ...initial, light: true },
    revision: 8,
  });
  const terminal = await Platform();
  expect(mocks.db.findUnique).toHaveBeenCalledWith({
    where: { userId: settings.owner },
  });
  expect(terminal.props).toMatchObject({
    owner: settings.owner,
    revision: 8,
    settings: { light: true },
  });
});
it("не позволяет отправить настройки из другой сессии или повреждённые данные", async () => {
  expect((await save({ ...settings, owner: "account-B" })).status).toBe(403);
  expect(
    (
      await save({
        ...settings,
        state: { ...initial, marks: { X: [{ kind: "Сигнал" }] } },
      })
    ).status,
  ).toBe(400);
  expect(mocks.db.createMany).not.toHaveBeenCalled();
  expect(mocks.db.updateMany).not.toHaveBeenCalled();
});
it("не перезаписывает настройки другой вкладки при конфликте версий", async () => {
  mocks.db.createMany
    .mockResolvedValueOnce({ count: 1 })
    .mockResolvedValueOnce({ count: 0 });
  expect(await (await save(settings)).json()).toEqual({ revision: 1 });
  expect((await save(settings)).status).toBe(409);
  mocks.db.updateMany
    .mockResolvedValueOnce({ count: 0 })
    .mockResolvedValueOnce({ count: 1 });
  const next = { ...settings, revision: 1 };
  expect((await save(next)).status).toBe(409);
  expect(mocks.db.updateMany.mock.calls[0][0].where).toEqual({
    userId: settings.owner,
    revision: 1,
  });
  expect(await (await save(next)).json()).toEqual({ revision: 2 });
});
it.each([
  [false, true, "admin@example.invalid", false],
  [true, false, "user@example.invalid", false],
  [true, false, "admin@example.invalid", true],
  [true, true, "user@example.invalid", true],
] as const)(
  "проверяет доступ к странице и API %s %s %s",
  async (enabled, users, email, allowed) => {
    mocks.feature.mockResolvedValue([
      ...(!enabled ? [{ key: "platform" }] : []),
      ...(!users ? [{ key: "platformPublicAccess" }] : []),
    ]);
    mocks.session.mockResolvedValue({ userId: settings.owner, email });
    if (allowed) {
      mocks.db.findUnique.mockResolvedValue(null);
      mocks.db.createMany.mockResolvedValue({ count: 1 });
      expect((await Platform()).props.owner).toBe(settings.owner);
    } else {
      await expect(Platform()).rejects.toThrow("/dashboard");
      expect(mocks.db.findUnique).not.toHaveBeenCalled();
    }
    expect((await GET()).status).toBe(allowed ? 200 : 403);
    expect((await save(settings)).status).toBe(allowed ? 200 : 403);
    if (!allowed) expect(mocks.db.createMany).not.toHaveBeenCalled();
  },
);
