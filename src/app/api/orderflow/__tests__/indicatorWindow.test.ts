import { expect, it } from "vitest";
import { closedWindow } from "../indicatorWindow";
it("исключает текущую свечу и сохраняет запрошенную глубину", () => {
  expect(closedWindow("5m", 300000, 600000, 975000)).toEqual({
    fromMs: 300000,
    toMs: 899999,
  });
});
it("открывает неделю в понедельник UTC", () => {
  const end = Date.parse("2026-12-07T00:00:00Z");
  const week = 604800000;
  expect(closedWindow("1w", week, week, end + 3 * 86400000)).toEqual({
    fromMs: end - week,
    toMs: end - 1,
  });
});
