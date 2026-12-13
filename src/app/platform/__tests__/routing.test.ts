import { it, expect } from "vitest";
import config from "../../../../next.config";
it("routes the terminal host locally and keeps exchange access scoped to terminal pages", async () => {
  const rules = await config.rewrites!();
  if (Array.isArray(rules) || !rules.beforeFiles)
    throw new Error("Missing host rewrite");
  const route = rules.beforeFiles.find((r) => r.destination === "/platform")!;
  const match = new RegExp("^" + route.has![0].value + "$");
  expect(match.test("platform.tradingstat.ru")).toBe(true);
  expect(match.test("tradingstat.ru")).toBe(false);
  expect(match.test("platformXtradingstatXru")).toBe(false);
  const headers = await config.headers!();
  const csp = (path: string) =>
    headers
      .find((h) => h.source === path)
      ?.headers.find((h) => h.key === "Content-Security-Policy")?.value;
  expect(csp("/:path*")).not.toContain("binance");
  expect(csp("/platform")).toContain("wss://stream.bybit.com");
  expect(csp("/")).toBe(csp("/platform"));
});
