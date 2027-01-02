// @vitest-environment node
// jose требует «настоящий» Uint8Array: TextEncoder из jsdom отдаёт объект из
// другого реалма, и подпись падает на проверке типа.
import { describe, it, expect, beforeAll } from "vitest";
import { NextRequest } from "next/server";
import { SignJWT } from "jose";
import { proxy as handle } from "@/proxy";
import { NextFetchEvent } from "next/dist/server/web/spec-extension/fetch-event";

function middleware(request: NextRequest) {
  return handle(request, new NextFetchEvent({ request, page: request.nextUrl.pathname, context: undefined }));
}

// Демо-сессия («посмотреть без регистрации») ходит по общему аккаунту, поэтому
// запрет на изменения — не косметика, а единственное, что мешает первому же
// гостю его испортить. Гард живёт в middleware: роутов с мутациями семь
// десятков, и точечные проверки в них рано или поздно забудут добавить.

const SECRET = "test-secret-for-middleware";

async function token(claims: Record<string, unknown>, age = 0): Promise<string> {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt(Math.floor(Date.now() / 1000) - age)
    .setExpirationTime("1h")
    .sign(new TextEncoder().encode(SECRET));
}

function request(path: string, method: string, jwt: string): NextRequest {
  const req = new NextRequest(`https://example.com${path}`, { method });
  req.cookies.set("ts_session", jwt);
  return req;
}

const demoClaims = { userId: "demo-1", email: "demo@tradestats.local", demo: true, v: 0 };
const userClaims = { userId: "u-1", email: "user@example.com", demo: false, v: 0 };

it("issues a distinct script nonce for every document and forwards it to Next", async () => {
  const policies = new Set<string>();
  for (let i = 0; i < 2; i++) {
    const req = new NextRequest("https://example.com/", { headers: { "x-nonce": "ignored" } });
    const res = await middleware(req);
    const policy = res.headers.get("content-security-policy")!;
    const nonce = res.headers.get("x-middleware-request-x-nonce")!;
    expect(nonce).toBeTruthy();
    expect(nonce).not.toBe("ignored");
    const scripts = policy.split("; ").find(line => line.startsWith("script-src"));
    expect(scripts).toContain("'nonce-" + nonce + "'");
    expect(policy.split("; ").find(line => line.startsWith("style-src"))).toContain("https://accounts.google.com/gsi/style");
    expect(scripts).not.toContain("'unsafe-inline'");
    expect(res.headers.get("x-middleware-request-content-security-policy")).toBe(policy);
    policies.add(policy);
  }
  expect(policies.size).toBe(2);
});

describe("Продление сессии", () => {
  beforeAll(() => { process.env.JWT_SECRET = SECRET; });

  it("не перевыпускает свежий JWT на каждый запрос, старый продлевает", async () => {
    const fresh = await middleware(request("/api/accounts", "GET", await token(userClaims)));
    expect(fresh.cookies.get("ts_session")).toBeUndefined();
    const old = await middleware(request("/api/accounts", "GET", await token(userClaims, 300)));
    expect(old.cookies.get("ts_session")?.maxAge).toBe(5 * 3600);
  });

  it.each(["/api/demo", "/api/demo/exit", "/api/auth/logout", "/api/auth/login", "/api/account/delete"])(
    "не продлевает сессию при смене авторизации %s", async (path) => {
      const res = await middleware(request(path, "POST", await token(userClaims, 300)));
      expect(res.cookies.get("ts_session")).toBeUndefined();
    },
  );

  it.each([demoClaims, userClaims])("не принимает запоздалое продление после выхода $userId", async (claims) => {
    const late = await middleware(request("/api/accounts", "GET", await token(claims, 300)));
    const jwt = late.cookies.get("ts_session")!.value;
    for (const [path, status] of [["/login", 200], ["/dashboard", 307], ["/api/admin/users", 404]] as const) {
      const req = request(path, "GET", jwt);
      req.cookies.set("ts_logged_out", "1");
      const res = await middleware(req);
      expect(res.status).toBe(status);
      expect(res.cookies.get("ts_session")?.value).toBeFalsy();
    }
  });
});

describe("middleware: демо-режим только для чтения", () => {
  beforeAll(() => {
    process.env.JWT_SECRET = SECRET;
  });

  it("пропускает GET от демо-сессии", async () => {
    const res = await middleware(request("/api/stats", "GET", await token(demoClaims)));
    expect(res.status).toBe(200);
  });

  it("отклоняет POST от демо-сессии", async () => {
    const res = await middleware(request("/api/accounts", "POST", await token(demoClaims)));
    expect(res.status).toBe(403);
  });

  it.each(["PUT", "PATCH", "DELETE"])("отклоняет %s от демо-сессии", async (method) => {
    const res = await middleware(request("/api/accounts/x", method, await token(demoClaims)));
    expect(res.status).toBe(403);
  });

  it.each(["/api/demo/exit", "/api/auth/logout"])(
    "пропускает %s — иначе из демо было бы не выйти",
    async (path) => {
      // Кнопка «Выйти» в меню шлёт именно POST /api/auth/logout: под общий
      // запрет она попадать не должна, иначе cookie демо остаётся навсегда.
      const res = await middleware(request(path, "POST", await token(demoClaims)));
      expect(res.status).toBe(200);
    },
  );

  it("не трогает POST обычного пользователя", async () => {
    const res = await middleware(request("/api/accounts", "POST", await token(userClaims)));
    expect(res.status).toBe(200);
  });
});

// Спрятать пункт в меню недостаточно: адрес всё равно можно ввести руками, а
// через настройки демо-гость менял бы общий аккаунт (и таймзону в собственной
// cookie, которая переживала бы выход из демо).
describe("middleware: разделы, закрытые в демо", () => {
  beforeAll(() => {
    process.env.JWT_SECRET = SECRET;
  });

  it.each([
    "/dashboard/settings",
    "/dashboard/settings/risk",
    "/dashboard/accounts",
    "/dashboard/playbooks",
    "/dashboard/orderflow",
    "/dashboard/liqmap",
    "/dashboard/recommendations",
    "/dashboard/forex",
    "/admin",
  ])("уводит демо-сессию с %s на обзор", async (path) => {
    const res = await middleware(request(path, "GET", await token(demoClaims)));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toContain("/dashboard");
  });

  it.each(["/api/admin/users", "/api/notifications", "/api/playbooks", "/api/orderflow/meta", "/api/recommendations"])(
    "закрывает и чтение %s — иначе раздел доступен в обход интерфейса",
    async (path) => {
      const res = await middleware(request(path, "GET", await token(demoClaims)));
      expect(res.status).toBe(403);
    },
  );

  it.each(["/dashboard", "/dashboard/analytics", "/dashboard/trades", "/dashboard/news", "/api/stats"])(
    "оставляет открытым %s",
    async (path) => {
      const res = await middleware(request(path, "GET", await token(demoClaims)));
      expect(res.status).toBe(200);
    },
  );

  it("обычному пользователю закрытые в демо разделы доступны", async () => {
    const res = await middleware(request("/dashboard/settings", "GET", await token(userClaims)));
    expect(res.status).toBe(200);
  });
});
