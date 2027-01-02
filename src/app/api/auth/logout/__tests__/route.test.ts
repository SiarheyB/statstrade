// @vitest-environment node
import { describe, it, expect, vi } from "vitest";
import { POST } from "../route";
import { POST as exitDemo } from "@/app/api/demo/exit/route";
import { SESSION_MAX_AGE_SECONDS } from "@/lib/sessionCookies";

vi.mock("@/lib/db", () => ({ prisma: {} }));

describe("Выход", () => {
  const request = (accept: string) => new Request("https://example.com/api/auth/logout", {
    method: "POST", headers: { accept },
  });

  it("сохраняет JSON для клиентов API, включая гостя", async () => {
    const res = await POST(request("application/json"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(res.cookies.get("ts_session")?.value).toBe("");
  });

  it.each([
    ["/login", () => POST(request("text/html,application/xhtml+xml"))],
    ["/", () => exitDemo(new Request("https://example.com/api/demo/exit", { method: "POST" }))],
    ["/register", () => exitDemo(new Request("https://example.com/api/demo/exit?register=1", { method: "POST" }))],
  ] as const)("возвращает 303 на %s с удалением обеих cookie и защитой от позднего продления", async (path, exit) => {
    const res = await exit();
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(path);
    expect(res.headers.get("cache-control")).toContain("no-store");
    for (const name of ["ts_session", "ts_2fa_pending"]) {
      expect(res.cookies.get(name)).toMatchObject({ value: "", path: "/", expires: new Date(0) });
    }
    expect(res.cookies.get("ts_logged_out")).toMatchObject({
      value: "1", httpOnly: true, path: "/", maxAge: SESSION_MAX_AGE_SECONDS,
    });
  });
});
