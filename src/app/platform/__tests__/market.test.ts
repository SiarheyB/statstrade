import { describe, it, expect } from "vitest";
import {
  initial,
  chartLink,
  fromLink,
  preferences,
  position,
  endpoints,
  quotes,
  history,
  live,
  merge,
  bar,
  crossed,
  studies,
  frames,
  venues,
} from "../market";
import { calculate } from "../studies";
const row = [60000, "100", "102", "99", "101", "3"];
const bars = history(
  Array.from({ length: 64 }, (_, i) => [
    60000 * (i + 1),
    100 + i,
    102 + i,
    99 + i,
    101 + i,
    3,
  ]),
);
describe("данные терминала", () => {
  it.each(venues)("создаёт подписки %s", (v) => {
    const api = endpoints(v, "BTCUSDT");
    expect(new Set(frames.map(api.topic)).size).toBe(frames.length);
    expect(api.history("1h")).toContain(
      v.startsWith("Bybit") ? "interval=60" : "interval=1h",
    );
    expect(api.socket.startsWith("wss://")).toBe(true);
  });
  it("нормализует обратный порядок Bybit, убирает дубли и повреждённые свечи", () => {
    expect(
      history({
        result: { list: [[120000, ...row.slice(1)], row, row, [0], null] },
      }).map((b) => b.time),
    ).toEqual([60, 120]);
    expect(bar([1, 1, 1, 2, 4, 0])).toBeNull();
    expect(() => history({ retCode: 500 })).toThrow();
  });
  it("обновляет свечу из обоих потоков и игнорирует запоздавшие пакеты", () => {
    const a = live(
      JSON.stringify({
        stream: "x",
        data: { k: { t: 60000, o: 100, h: 102, l: 99, c: 101, v: 3 } },
      }),
    );
    const b = live(
      JSON.stringify({
        topic: "x",
        data: [
          {
            start: 60000,
            open: 100,
            high: 102,
            low: 99,
            close: 101,
            volume: 3,
          },
        ],
      }),
    );
    expect(a).toEqual(b);
    expect(a.candle).toEqual(bar(row));
    expect(merge(bars, a.candle!)).toBe(bars);
    expect(merge([bars[0]], bars[1])).toHaveLength(2);
    expect(merge([bars[0]], a.candle!)).toHaveLength(1);
  });
  it("сопоставляет оборот и суточное изменение, отбрасывает неактивные пары", () => {
    const data = quotes([
      { symbol: "ETHUSDT", lastPrice: 99, openPrice: 100, quoteVolume: 101 },
      { symbol: "ETHBTC" },
      { symbol: "BTCUSDT", quoteVolume: 0 },
    ]);
    expect(data).toHaveLength(1);
    expect(data[0].change).toBeCloseTo(-1);
    expect(
      quotes({
        result: {
          list: [
            {
              symbol: "ETHUSDT",
              lastPrice: 99,
              price24hPcnt: -0.01,
              turnover24h: 101,
            },
          ],
        },
      })[0].change,
    ).toBe(-1);
  });
  it("проверяет восстановленные настройки", () => {
    expect(preferences.parse(initial)).toEqual(initial);
    expect(
      preferences.safeParse({ ...initial, symbol: "ETH&", count: 0 }).success,
    ).toBe(false);
  });
  it("считает лонг и шорт, отклоняет неверный стоп", () => {
    const a = { price: 100, time: 60 },
      b = { price: 90, time: 120 };
    expect(position({ kind: "Лонг", a, b }, 50)).toEqual({
      target: 130,
      size: 5,
    });
    expect(position({ kind: "Шорт", a, b }, 50)).toBeNull();
    expect(position({ kind: "Шорт", a: b, b: a, rr: 2 }, 50)).toEqual({
      target: 70,
      size: 5,
    });
  });
  it("одно касание цены вызывает одно оповещение", () => {
    expect(crossed(10, 11, 11)).toBe(true);
    expect(crossed(11, 12, 11)).toBe(false);
    expect(crossed(12, 10, 11)).toBe(true);
  });
});
describe("индикаторы", () => {
  it.each(studies)(
    "%s сохраняет шкалу времени и не использует будущие данные",
    (s) => {
      calculate(s, bars).forEach((line, i) => {
        expect(line.length).toBe(bars.length);
        expect(line.slice(0, 60)).toEqual(calculate(s, bars.slice(0, 60))[i]);
        expect(Number.isFinite(line.at(-1))).toBe(true);
      });
    },
  );
  it("совпадает с ручным расчётом", () => {
    expect(calculate("SMA 50", bars)[0][49]).toBe(125.5);
    expect(calculate("RSI 14", bars)[0][14]).toBe(100);
    expect(calculate("ATR 14", bars)[0][13]).toBeCloseTo(3);
    expect(calculate("VWAP", bars)[0][0]).toBeCloseTo(302 / 3);
    expect(calculate("Bollinger", bars)[0][19]).toBeCloseTo(110.5);
  });
});
it("shares only the symbol, venue and timeframe and rejects invalid links", () => {
  const link = new URL(
    chartLink("http://localhost/platform?secret=test#xyz", {
      ...initial,
      symbol: "ETHUSDT",
      venue: "Bybit Futures",
    }),
  );
  expect(link.hash).toBe("");
  expect([...link.searchParams.keys()]).toEqual(["pair", "venue", "frame"]);
  expect(fromLink(link.search, initial)).toMatchObject({
    symbol: "ETHUSDT",
    venue: "Bybit Futures",
  });
  expect(fromLink("?pair=x&venue=y&frame=z", initial)).toBe(initial);
});
it("расширяет прежние восемь интервалов в настройках и шаблонах", () => {
  const legacy = {
    ...initial,
    count: 8,
    intervals: initial.intervals.slice(0, 8).reverse(),
    sync: undefined,
    instruments: undefined,
  };
  const migrated = preferences.parse({
    ...legacy,
    layouts: [{ ...legacy, name: "Старая сетка" }],
  });
  for (const item of [migrated, migrated.layouts[0]]) {
    expect(item.intervals.slice(0, 8)).toEqual(legacy.intervals);
    expect(item.intervals).toHaveLength(16);
    expect(item.sync).toEqual(initial.sync);
  }
  expect(preferences.safeParse({ ...legacy, count: 11 }).success).toBe(false);
});

it("заменяет только прежний автоматический набор инструментов и сохраняет ручной выбор", async () => {
  const { legacyDefaultPins } = await import("../drawingTools");
  const old = { ...initial, pinsVersion: undefined };
  expect(initial.pins).toEqual([]);
  expect(preferences.parse({ ...old, pins: undefined }).pins).toEqual([]);
  expect(preferences.parse({ ...old, pins: legacyDefaultPins }).pins).toEqual(
    [],
  );
  const custom = legacyDefaultPins.slice(1);
  expect(preferences.parse({ ...old, pins: custom }).pins).toEqual(custom);
  expect(
    preferences.parse({ ...initial, pins: legacyDefaultPins }).pins,
  ).toEqual(legacyDefaultPins);
});
it("проверяет свойства рисунков, изолирует слои и видимость в окнах одного инструмента", async () => {
  const { drawing } = await import("../market");
  const { onChart, reorder, frameRange } = await import("../drawingOptions");
  const level = drawing.parse({
    kind: "Уровень",
    a: { price: 1, time: 60 },
    pane: 1,
    layoutName: "День",
    visibleFrames: frameRange("На текущем и выше", "4h"),
  });
  expect(onChart(level, 1, "4h", "День")).toBe(true);
  expect(onChart(level, 0, "4h", "День")).toBe(false);
  expect(onChart(level, 1, "1h", "День")).toBe(false);
  expect(onChart(level, 1, "4h", "Ночь")).toBe(false);
  for (const invalid of [
    { color: "red" },
    { width: 0 },
    { opacity: 110 },
    { visibleFrames: ["9d"] },
    { dash: "bad" },
  ])
    expect(drawing.safeParse({ ...level, ...invalid }).success).toBe(false);
  const hidden = { ...level, hidden: true },
    above = { ...level, color: "#ff9800" };
  expect(
    reorder([level, hidden, above], level, "На передний план", [level, above]),
  ).toEqual([hidden, above, level]);
});
