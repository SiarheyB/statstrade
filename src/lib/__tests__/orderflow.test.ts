import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  latestBookFindMany: vi.fn(),
  queryRaw: vi.fn(),
  findMany: vi.fn(),
  obCandleFindMany: vi.fn(),
  executeRaw: vi.fn(), // для $executeRaw (сохранение свечей с Binance в БД)
}));

vi.mock("@/lib/db", () => ({
  prisma: {
    $queryRaw: mocks.queryRaw,
    $executeRaw: mocks.executeRaw,
    obBigTrade: { findMany: mocks.findMany },
    obCandle: {
      findMany: mocks.obCandleFindMany,
    },
    // Профиль текущего стакана: живое окно читает его по первичному ключу.
    obLatestBook: { findMany: mocks.latestBookFindMany },
  },
}));

import {
  fetchOrderflowCandles,
  computeDelta,
  computeFootprint,
  computeBA,
  computeBigTrades,
  computeOrderflow,
  rollupLevelFor,
  bucketSpanCols,
  fillCoarseBucketGaps,
  CANDLES_IN_WINDOW,
  TF_MS,
} from "@/lib/orderflow";

// computeOrderflow сначала спрашивает ПОКРЫТИЕ уровня (MIN/MAX bucket в таблице
// счётчиков) и только потом читает данные — см. pickCoveringLevel.
const covers = (fromMs: number, toMs: number) => [{ lo: new Date(fromMs), hi: new Date(toMs) }];
const noCoverage = [{ lo: null, hi: null }];

beforeEach(() => {
  mocks.queryRaw.mockReset();
  mocks.findMany.mockReset();
  mocks.obCandleFindMany.mockReset();
  mocks.executeRaw.mockReset();
  mocks.latestBookFindMany.mockReset();
  mocks.latestBookFindMany.mockResolvedValue([]);
});

describe("fetchOrderflowCandles", () => {
  beforeEach(() => {
    mocks.obCandleFindMany.mockReset();
  });

  it("maps ObCandle rows to OfCandle", async () => {
    const now = Date.now();
    const fromMs = now - 3_600_000 * 100;
    mocks.obCandleFindMany.mockResolvedValue([
      { t: new Date(fromMs + 1000), o: 100, h: 110, l: 90, c: 105 },
      { t: new Date(now - 600_000), o: 105, h: 115, l: 95, c: 108 },
    ]);

    const out = await fetchOrderflowCandles("BTCUSDT", "binance", "1h", fromMs, now);
    expect(out).toHaveLength(2);
    expect(out[0]).toEqual({ t: fromMs + 1000, o: 100, h: 110, l: 90, c: 105 });
  });

  it("uses 1m fallback for unknown range", async () => {
    mocks.obCandleFindMany.mockResolvedValue([]);

    const out = await fetchOrderflowCandles("BTCUSDT", "binance-spot", "weird", 0, 1);
    expect(out).toEqual([]);
    expect(mocks.obCandleFindMany).toHaveBeenCalledWith({
      where: {
        symbol: "BTCUSDT",
        exchange: "binance-spot",
        interval: "1m",
        t: { gte: new Date(0), lte: new Date(1) },
      },
      orderBy: { t: "asc" },
      select: { t: true, o: true, h: true, l: true, c: true },
    });
  });

  it("returns [] when findMany throws", async () => {
    mocks.obCandleFindMany.mockRejectedValue(new Error("db"));
    const out = await fetchOrderflowCandles("BTCUSDT", "binance", "1h", 0, 1);
    expect(out).toEqual([]);
  });
});

describe("fetchOrderflowCandles: живая свеча", () => {
  // Ради формирующейся свечи функция ходит в Binance. Графику это нужно
  // (опрос раз в 3 с), детекторам — нет: 366 из ~400 мс их времени уходило
  // именно сюда.
  // Ровно столько, сколько ждёт окно 1h (CANDLES_IN_WINDOW). При меньшем
  // числе срабатывает ДРУГОЙ путь — дозагрузка истории с биржи, и она от
  // live не зависит.
  const rows = Array.from({ length: 800 }, (_, i) => ({
    t: new Date(i * 3600_000), o: 1, h: 2, l: 0.5, c: 1.5,
  }));

  it("по умолчанию дозапрашивает свежую свечу", async () => {
    mocks.obCandleFindMany.mockResolvedValue(rows);
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true, json: async () => [],
    } as unknown as Response);
    await fetchOrderflowCandles("BTCUSDT", "binance-futures", "1h", 0, 1e12);
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it("не перезагружает короткое окно детектора, но добирает пропущенную свечу", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("[]"));
    try {
      mocks.obCandleFindMany.mockResolvedValue(rows.slice(0, 50));
      await fetchOrderflowCandles("BTCUSDT", "binance-futures", "1h", 0, 50 * 3600000, { live: false });
      expect(spy).not.toHaveBeenCalled();
      mocks.obCandleFindMany.mockResolvedValue(rows.slice(0, 49));
      await fetchOrderflowCandles("BTCUSDT", "binance-futures", "1h", 0, 50 * 3600000, { live: false });
      expect(spy).toHaveBeenCalledOnce();
    } finally { spy.mockRestore(); }
  });

  it("с live:false в сеть не ходит", async () => {
    mocks.obCandleFindMany.mockResolvedValue(rows);
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true, json: async () => [],
    } as unknown as Response);
    const out = await fetchOrderflowCandles("BTCUSDT", "binance-futures", "1h", 0, 1e12, { live: false });
    expect(spy).not.toHaveBeenCalled();
    expect(out.length).toBe(rows.length);
    spy.mockRestore();
  });
});

describe("computeDelta", () => {
  // Имя таблицы приезжает значением (Prisma.raw — выбранный уровень каскада).
  const deltaTableOf = (callIndex: number): string => {
    const call = mocks.queryRaw.mock.calls[callIndex] ?? [];
    const template = Array.isArray(call[0]) ? (call[0] as string[]).join(" ") : "";
    const values = call
      .slice(1)
      .map((v: unknown) => (v as { strings?: string[] })?.strings?.join("") ?? "")
      .join(" ");
    return `${template} ${values}`;
  };

  it("returns null when both the rollup and the raw fallback are empty", async () => {
    // Три уровня каскада + сырой ObTrade.
    mocks.queryRaw.mockResolvedValue([]);
    expect(await computeDelta("BTCUSDT", "binance", 0, 1000, 4)).toBeNull();
    expect(mocks.queryRaw).toHaveBeenCalledTimes(4);
  });

  it("не трогает сырьё, когда rollup ответил", async () => {
    mocks.queryRaw.mockResolvedValueOnce([{ col: 0, buy: 1, sell: 1 }]);
    await computeDelta("BTCUSDT", "binance", 0, 1000, 4);
    expect(mocks.queryRaw).toHaveBeenCalledTimes(1);
  });

  it("падает на сырой ObTrade, пока каскад не наполнен", async () => {
    mocks.queryRaw
      .mockResolvedValueOnce([]) // минутный пуст
      .mockResolvedValueOnce([]) // часовой пуст
      .mockResolvedValueOnce([]) // дневной пуст
      .mockResolvedValueOnce([{ col: 1, buy: 7, sell: 2 }]);
    const d = await computeDelta("BTCUSDT", "binance", 0, 1000, 4);
    expect(d!.delta).toEqual([0, 5, 0, 0]);
  });

  // Раньше дельта ЛЮБОГО таймфрейма читала только минутный слой: на 1d это
  // 365 суток, на 1w около четырёх лет, а колонок всегда 240 — одна колонка
  // шире недели складывалась из минутных строк. Замер на проде: 1690 мс в
  // среднем на вызов.
  it("узкое окно читает минутный уровень", async () => {
    mocks.queryRaw.mockResolvedValue([{ col: 0, buy: 1, sell: 1 }]);
    await computeDelta("BTCUSDT", "binance-futures", 0, 60 * 60_000, 240);
    expect(deltaTableOf(0)).toContain('"ObTradeRollup"');
  });

  it("окно в месяцы читает часовой уровень", async () => {
    mocks.queryRaw.mockResolvedValue([{ col: 0, buy: 1, sell: 1 }]);
    const to = 40 * 86_400_000; // колонка ~4 часа
    await computeDelta("BTCUSDT", "binance-futures", 0, to, 240);
    expect(deltaTableOf(0)).toContain("ObTradeRollupH");
  });

  it("окно в годы читает дневной уровень", async () => {
    mocks.queryRaw.mockResolvedValue([{ col: 0, buy: 1, sell: 1 }]);
    const to = 4 * 365 * 86_400_000; // колонка ~6 суток
    await computeDelta("BTCUSDT", "binance-futures", 0, to, 240);
    expect(deltaTableOf(0)).toContain("ObTradeRollupD");
  });

  it("пока каскад догоняет историю, спускается на уровень мельче", async () => {
    mocks.queryRaw
      .mockResolvedValueOnce([]) // дневной ещё пуст
      .mockResolvedValueOnce([{ col: 0, buy: 3, sell: 1 }]); // часовой отвечает
    const to = 4 * 365 * 86_400_000;
    const d = await computeDelta("BTCUSDT", "binance-futures", 0, to, 240);
    expect(deltaTableOf(0)).toContain("ObTradeRollupD");
    expect(deltaTableOf(1)).toContain("ObTradeRollupH");
    expect(d!.buy[0]).toBe(3);
  });

  it("builds buy/sell/delta/cvd arrays and clamps cols", async () => {
    mocks.queryRaw.mockResolvedValueOnce([
      { col: 0, buy: 10, sell: 4, trades: 42 },
      { col: 3, buy: 5, sell: 9, trades: 13 },
      { col: 99, buy: 1, sell: 1, trades: 7 }, // вне диапазона -> clamp к cols-1
    ]);
    const d = await computeDelta("BTCUSDT", "binance", 0, 1000, 4);
    expect(d).not.toBeNull();
    expect(d!.buy).toEqual([10, 0, 0, 6]);
    expect(d!.sell).toEqual([4, 0, 0, 10]);
    expect(d!.delta).toEqual([6, 0, 0, -4]);
    expect(d!.cvd).toEqual([6, 6, 6, 2]);
    expect(d!.trades).toEqual([42, 0, 0, 20]);
    expect(deltaTableOf(0)).toContain('SUM("trades")');
    expect(mocks.queryRaw).toHaveBeenCalledTimes(1);
    expect(d!.times).toHaveLength(4);
  });
});

describe("computeFootprint", () => {
  it("returns null when both the rollup and the raw fallback are empty", async () => {
    mocks.queryRaw.mockResolvedValueOnce([]); // ObFootprintRollup
    mocks.queryRaw.mockResolvedValueOnce([]); // fallback на сырой ObFootprint
    expect(await computeFootprint("BTCUSDT", "binance", "15m", 0, 1000)).toBeNull();
    expect(mocks.queryRaw).toHaveBeenCalledTimes(2);
  });

  it("не трогает сырьё, когда rollup ответил", async () => {
    mocks.queryRaw.mockResolvedValueOnce([{ candle: BigInt(0), price: 1, buy: 1, sell: 1 }]);
    await computeFootprint("BTCUSDT", "binance", "15m", 0, 1000);
    expect(mocks.queryRaw).toHaveBeenCalledTimes(1);
  });

  it("groups levels by candle, skips zero-volume rows, tracks maxVol", async () => {
    mocks.queryRaw.mockResolvedValueOnce([
      { candle: BigInt(1000), price: 100, buy: 2, sell: 3 },
      { candle: BigInt(1000), price: 101, buy: 0, sell: 0 }, // пропускается
      { candle: BigInt(2000), price: 102, buy: 4, sell: 1 },
    ]);
    const fp = await computeFootprint("BTCUSDT", "binance", "15m", 0, 1000);
    expect(fp).not.toBeNull();
    expect(fp!.interval).toBe(15 * 60_000);
    expect(fp!.maxVol).toBe(5);
    expect(fp!.candles).toEqual([
      { t: 1000, levels: [{ price: 100, buy: 2, sell: 3 }] },
      { t: 2000, levels: [{ price: 102, buy: 4, sell: 1 }] },
    ]);
  });
});

describe("computeBA", () => {
  it("uses the rollup fast path and returns ratios", async () => {
    mocks.queryRaw.mockResolvedValueOnce([
      { col: 0, full_bid: 10, full_ask: 10, near_bid: 5, near_ask: 5 },
      { col: 1, full_bid: 0, full_ask: 0, near_bid: 0, near_ask: 0 },
    ]);
    const ba = await computeBA("BTCUSDT", "binance", 0, 1000, 2);
    expect(ba).not.toBeNull();
    expect(ba!.times).toHaveLength(2);
    expect(ba!.full).toEqual([0.5, 0.5]);
    expect(ba!.near).toEqual([0.5, 0.5]);
  });

  it("falls back to raw path when rollup is empty", async () => {
    mocks.queryRaw.mockResolvedValueOnce([]); // rollup пуст
    mocks.queryRaw.mockResolvedValueOnce([
      { col: 0, full_bid: 20, full_ask: 10, near_bid: 8, near_ask: 2 },
      { col: 1, full_bid: 6, full_ask: 6, near_bid: 0, near_ask: 0 },
    ]);
    const ba = await computeBA("BTCUSDT", "binance", 0, 1000, 2);
    expect(ba).not.toBeNull();
    expect(ba!.full[0]).toBeCloseTo(20 / 30, 5);
    expect(ba!.near[0]).toBeCloseTo(8 / 10, 5);
    expect(ba!.full[1]).toBe(0.5);
  });
});

describe("computeBigTrades", () => {
  it("maps rows to BigTrade with epoch t", async () => {
    mocks.findMany.mockResolvedValueOnce([
      { t: new Date(1000), price: 50000, qty: 0.5, side: "buy", exchange: "binance" },
      { t: new Date(2000), price: 50010, qty: 1.2, side: "sell", exchange: "binance" },
    ]);
    const out = await computeBigTrades("BTCUSDT", "binance", 0, 3000, 60);
    expect(out).toEqual([
      { t: 1000, price: 50000, qty: 0.5, side: "buy", exchange: "binance" },
      { t: 2000, price: 50010, qty: 1.2, side: "sell", exchange: "binance" },
    ]);
  });
});

describe("computeOrderflow", () => {
  it("returns null when both rollup and legacy cells are empty", async () => {
    // Ни один уровень каскада не покрыт, сырьё тоже пусто.
    mocks.queryRaw.mockResolvedValue([]);
    expect(await computeOrderflow("BTCUSDT", "binance", 0, 1000)).toBeNull();
  });

  it("builds heatmap from rollup (fast path) with last-snapshot profile", async () => {
    // 1: покрытие минутного уровня, 2: cells rollup, 3: colStats, 4: lastRows
    mocks.queryRaw
      .mockResolvedValueOnce(covers(0, 1000))
      .mockResolvedValueOnce([
        { col: 0, price: 100, vol: 50 },
        { col: 1, price: 105, vol: 30 },
      ])
      .mockResolvedValueOnce([
        { col: 0, n: 1, ex: 1, mid: 102.5 },
        { col: 1, n: 1, ex: 1 },
      ])
      .mockResolvedValueOnce([
        { t: new Date(1000), exchange: "binance", price: 100, bidVol: 5, askVol: 7 },
      ]);
    const hm = await computeOrderflow("BTCUSDT", "binance", 0, 1000);
    expect(hm).not.toBeNull();
    expect(hm!.bins).toBe(110);
    expect(hm!.cols).toBe(240);
    expect(hm!.grid).toHaveLength(240);
    expect(hm!.grid[0]).toHaveLength(110);
    expect(hm!.maxVal).toBe(50);
    expect(hm!.price).toBe(100);
    expect(hm!.profileMax).toBe(12);
    expect(hm!.midpoints?.[0]).toBe(102.5);
    expect(hm!.midpoints?.at(-1)).toBeNull();
    expect(hm!.times).toHaveLength(240);
  });

  it("falls back to legacy raw path and uses mid price when no last snapshot", async () => {
    // 1: уровни каскада не покрыты, 2: legacy cells, 3: legacy colStats, 4: lastRows empty
    mocks.queryRaw
      .mockResolvedValueOnce(noCoverage)
      .mockResolvedValueOnce(noCoverage)
      .mockResolvedValueOnce(noCoverage)
      .mockResolvedValueOnce([{ col: 0, price: 100, vol: 40 }])
      .mockResolvedValueOnce([{ col: 0, n: 1, ex: 1 }])
      .mockResolvedValueOnce([]);
    const hm = await computeOrderflow("BTCUSDT", "binance", 0, 1000);
    expect(hm).not.toBeNull();
    expect(hm!.maxVal).toBe(40);
    // без lastRows цена = середина диапазона
    expect(hm!.price).toBeGreaterThan(99);
    expect(hm!.profileMax).toBe(0);
  });
});

// ─── Каскад агрегатов (ORDERFLOW_PERF_PLAN.md §4) ──────────────────────────

describe("rollupLevelFor", () => {
  // Уровень выбирает не таймфрейм, а ширина колонки: агрегат не должен быть
  // грубее колонки, в которую он схлопывается.
  const levelForRange = (range: string) => {
    const to = Date.now();
    const from = to - TF_MS[range] * CANDLES_IN_WINDOW[range];
    return rollupLevelFor(from, to, 240);
  };

  it("мелкие таймфреймы читают минутный уровень", () => {
    expect(levelForRange("5m")).toBe("minute");
    expect(levelForRange("15m")).toBe("minute");
  });

  it("средние — часовой", () => {
    expect(levelForRange("1h")).toBe("hour");
    expect(levelForRange("4h")).toBe("hour");
  });

  it("старшие — дневной", () => {
    expect(levelForRange("12h")).toBe("day");
    expect(levelForRange("1d")).toBe("day");
    expect(levelForRange("1w")).toBe("day");
  });

  it("выбранный бакет никогда не грубее колонки", () => {
    const bucketMs = { minute: 60_000, hour: 3600_000, day: 86_400_000 };
    for (const range of Object.keys(CANDLES_IN_WINDOW)) {
      const to = Date.now();
      const from = to - TF_MS[range] * CANDLES_IN_WINDOW[range];
      const colMs = (to - from) / 240;
      expect(bucketMs[levelForRange(range)]).toBeLessThanOrEqual(colMs);
    }
  });
});

// Пропуски в карте лимитных ордеров: бакет прочитанного уровня бывает шире
// колонки сетки, и тогда карта рисуется полосами через одну (было видно на 4h).
describe("bucketSpanCols", () => {
  const spanForRange = (range: string, levelMs: number) => {
    const to = Date.now();
    const from = to - TF_MS[range] * CANDLES_IN_WINDOW[range];
    return bucketSpanCols(levelMs, from, to, 240);
  };

  it("бакет уже колонки укладывается в одну колонку", () => {
    // 1h: колонка ≈3.3 часа при часовом бакете — то, что у пользователя и
    // выглядело правильно.
    expect(spanForRange("1h", 3600_000)).toBe(1);
    expect(spanForRange("5m", 60_000)).toBe(1);
    expect(spanForRange("15m", 60_000)).toBe(1);
  });

  it("дневной бакет на 4h занимает больше одной колонки", () => {
    // Ровно случай из бага: окно 133 дня, колонка ≈13 часов, сутки не влезают.
    expect(spanForRange("4h", 86_400_000)).toBeGreaterThan(1);
  });

  it("на старших таймфреймах дневной бакет снова умещается в колонку", () => {
    for (const range of ["12h", "1d", "1w"]) {
      expect(spanForRange(range, 86_400_000)).toBe(1);
    }
  });

  it("не делит на ноль на вырожденном окне", () => {
    expect(bucketSpanCols(60_000, 100, 100, 240)).toBe(1);
    expect(bucketSpanCols(60_000, 0, 1000, 0)).toBeGreaterThanOrEqual(1);
  });
});

describe("fillCoarseBucketGaps", () => {
  const col = (v: number) => [v, 0, v];

  it("ничего не трогает, когда бакет умещается в колонку", () => {
    const grid = [col(1), [0, 0, 0], col(2)];
    fillCoarseBucketGaps(grid, 1);
    expect(grid[1]).toEqual([0, 0, 0]);
  });

  it("продлевает колонку на ширину бакета", () => {
    const grid = [col(1), [0, 0, 0], col(2), [0, 0, 0]];
    fillCoarseBucketGaps(grid, 2);
    expect(grid[1]).toEqual(col(1));
    expect(grid[3]).toEqual(col(2));
  });

  it("не затягивает настоящие провалы в данных", () => {
    // Три пустые колонки подряд при бакете шириной в две — это простой сбора,
    // а не следствие грубого бакета: такую дыру видеть надо.
    const grid = [col(1), [0, 0, 0], [0, 0, 0], [0, 0, 0], col(2)];
    fillCoarseBucketGaps(grid, 2);
    expect(grid[1]).toEqual(col(1));
    expect(grid[2]).toEqual([0, 0, 0]);
    expect(grid[3]).toEqual([0, 0, 0]);
  });

  it("не выдумывает данные перед первой заполненной колонкой", () => {
    const grid = [[0, 0, 0], [0, 0, 0], col(5)];
    fillCoarseBucketGaps(grid, 3);
    expect(grid[0]).toEqual([0, 0, 0]);
    expect(grid[1]).toEqual([0, 0, 0]);
  });

  it("копирует значения, а не ссылку на колонку", () => {
    const grid = [col(1), [0, 0, 0]];
    fillCoarseBucketGaps(grid, 2);
    grid[1][0] = 99;
    expect(grid[0][0]).toBe(1);
  });
});

describe("computeFootprint: выбор уровня каскада", () => {
  // Имя таблицы приходит либо значением (Prisma.raw — выбранный уровень), либо
  // прямо в шаблоне запроса (жёстко зашитый путь отката).
  const tableOf = (callIndex: number): string => {
    const call = mocks.queryRaw.mock.calls[callIndex] ?? [];
    const template = Array.isArray(call[0]) ? (call[0] as string[]).join(" ") : "";
    const values = call
      .slice(1)
      .map((v: unknown) => (v as { strings?: string[] })?.strings?.join("") ?? "")
      .join(" ");
    return `${template} ${values}`;
  };

  it("свечи от часа и выше читают часовой уровень", async () => {
    mocks.queryRaw.mockResolvedValue([{ candle: BigInt(0), price: 100, buy: 1, sell: 2 }]);
    await computeFootprint("BTCUSDT", "binance-futures", "1d", 0, 86_400_000);
    expect(tableOf(0)).toContain("ObFootprintRollupH");
  });

  it("мелкие свечи читают пятиминутный уровень", async () => {
    mocks.queryRaw.mockResolvedValue([{ candle: BigInt(0), price: 100, buy: 1, sell: 2 }]);
    await computeFootprint("BTCUSDT", "binance-futures", "5m", 0, 300_000);
    expect(tableOf(0)).toContain('"ObFootprintRollup"');
  });

  it("спускается на пятиминутный, пока часовой не наполнен", async () => {
    mocks.queryRaw
      .mockResolvedValueOnce([]) // часовой пуст
      .mockResolvedValueOnce([{ candle: BigInt(0), price: 100, buy: 1, sell: 2 }]);
    const fp = await computeFootprint("BTCUSDT", "binance-futures", "1d", 0, 86_400_000);
    expect(fp).not.toBeNull();
    expect(tableOf(0)).toContain("ObFootprintRollupH");
    expect(tableOf(1)).toContain('"ObFootprintRollup"');
  });
});

describe("computeOrderflow: выбор уровня каскада", () => {
  // Имя таблицы приходит в мок как Prisma.raw внутри значений запроса.
  const tablesOf = (callIndex: number): string => {
    const call = mocks.queryRaw.mock.calls[callIndex] ?? [];
    return call
      .slice(1)
      .map((v: unknown) => (v as { strings?: string[] })?.strings?.join("") ?? "")
      .join(" ");
  };
  const DAY = 86_400_000;

  it("широкое окно читает дневную таблицу, а не минутную", async () => {
    const to = Date.now();
    const from = to - 365 * DAY;
    mocks.queryRaw
      .mockResolvedValueOnce(covers(from, to)) // дневной уровень покрывает окно
      .mockResolvedValue([]);
    await computeOrderflow("BTCUSDT", "binance-futures", from, to);
    expect(tablesOf(0)).toContain("ObRollupBucketD"); // спросили покрытие дневного
    expect(tablesOf(1)).toContain("ObSnapshotRollupD"); // и читаем оттуда же
  });

  it("узкое окно читает минутную таблицу", async () => {
    const to = Date.now();
    const from = to - 3600_000;
    mocks.queryRaw
      .mockResolvedValueOnce(covers(from, to))
      .mockResolvedValue([]);
    await computeOrderflow("BTCUSDT", "binance-futures", from, to);
    expect(tablesOf(1)).toContain('"ObSnapshotRollup"');
  });

  it("не берёт уровень, покрывающий лишь кусок окна", async () => {
    // Ровно случай «каскад ещё догоняет историю»: дневной уровень свёрнут
    // только на треть окна, а минутный полон. Раньше выигрывал дневной — и
    // свежие две трети карты оставались пустыми.
    const to = Date.now();
    const from = to - 300 * DAY;
    mocks.queryRaw
      .mockResolvedValueOnce(covers(from, from + 100 * DAY)) // day: треть окна
      .mockResolvedValueOnce(covers(from, from + 50 * DAY)) // hour: шестая часть
      .mockResolvedValueOnce(covers(from, to)) // minute: всё окно
      .mockResolvedValueOnce([{ col: 0, price: 100, vol: 40 }])
      .mockResolvedValueOnce([{ col: 0, n: 2, ex: 1 }])
      .mockResolvedValue([]);
    const hm = await computeOrderflow("BTCUSDT", "binance-futures", from, to);
    expect(hm).not.toBeNull();
    expect(tablesOf(3)).toContain('"ObSnapshotRollup"');
  });

  it("когда никто не покрывает окно целиком, берёт покрывающий больше", async () => {
    const to = Date.now();
    const from = to - 300 * DAY;
    mocks.queryRaw
      .mockResolvedValueOnce(covers(from, from + 30 * DAY)) // day: десятая часть
      .mockResolvedValueOnce(covers(from, from + 200 * DAY)) // hour: две трети
      .mockResolvedValueOnce(covers(from, from + 10 * DAY)) // minute: обрезан ретеншном
      .mockResolvedValueOnce([{ col: 0, price: 100, vol: 40 }])
      .mockResolvedValueOnce([{ col: 0, n: 2, ex: 1 }])
      .mockResolvedValue([]);
    const hm = await computeOrderflow("BTCUSDT", "binance-futures", from, to);
    expect(hm).not.toBeNull();
    expect(tablesOf(3)).toContain("ObSnapshotRollupH");
  });

  it("узкое окно в глубоком прошлом поднимается на часовой уровень", async () => {
    // Минутный слой хранится ограниченное время, поэтому на старом отрезке он
    // пуст — карта должна прийти с часового, а не пропасть совсем.
    const to = Date.now() - 200 * DAY;
    const from = to - 3600_000;
    mocks.queryRaw
      .mockResolvedValueOnce([{ lo: null, hi: null }]) // минутный обрезан ретеншном
      .mockResolvedValueOnce(covers(from, to)) // часовой покрывает
      .mockResolvedValueOnce([{ col: 0, price: 100, vol: 40 }])
      .mockResolvedValueOnce([{ col: 0, n: 2, ex: 1 }])
      .mockResolvedValue([]);
    const hm = await computeOrderflow("BTCUSDT", "binance-futures", from, to);
    expect(hm).not.toBeNull();
    expect(tablesOf(2)).toContain("ObSnapshotRollupH");
  });

  it("level в опциях перекрывает автоматический выбор", async () => {
    const to = Date.now();
    const from = to - 3600_000;
    mocks.queryRaw
      .mockResolvedValueOnce(covers(from, to))
      .mockResolvedValue([]);
    await computeOrderflow("BTCUSDT", "binance-futures", from, to, { level: "day" });
    expect(tablesOf(0)).toContain("ObRollupBucketD");
  });
});
