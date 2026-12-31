import { describe, it, expect, vi } from "vitest";
import { depthHealth, columnBounds, histogram, mapPrefs, mapZones, marketSupport, zoneColors, wallAt } from "../mapModel";
import { makeStudy, paintProfile, paintStudy, paintZones, profileWidth } from "../renderMap";
import { zoneSummary } from "../mapCopy";
import { computePlotLayout, setChartTheme, CHART_COLORS, PADL } from "@/lib/candlestickChart";
import type { Panel } from "@/lib/depth";

const panel: Panel = {
  exchange: "binance-spot",
  bars: [
    {
      t: 300000,
      price: [99, 101, 98, 100],
      levels: Array(14).fill(10),
      mask: 16383,
      history: 30,
      z: [3.5, null, null, null, null, null, null, -4],
      flow: [17, 3, 33],
      tradeDelta: -11,
    },
  ],
};
describe("combined map", () => {
  it("only requests depth for explicitly supported venues, symbols and timeframes", () => {
    expect(marketSupport("ETHUSDT", "binance-spot", "1d")).toEqual({ market: true, interval: "1d" });
    expect(marketSupport("SOLUSDT", "binance-futures", "5m").market).toBe(false);
    expect(marketSupport("BTCUSDT", "other", "1h").market).toBe(false);
    expect(marketSupport("BTCUSDT", "binance-futures", "15m").interval).toBe("15m");
  });
  it("diagnoses the last closed bar even if old zones still exist", () => {
    const bar = panel.bars[0];
    const closed = { ...bar, t:600000, history:8, z:null, mask:0 };
    const current = { ...closed, t:900000, history:9 };
    const health = () => depthHealth([bar,closed,current], "5m", 960000);
    expect(health()).toEqual({kind:"partial"});
    closed.mask=1;
    expect(health()).toEqual({kind:"warm", n:8});
    const narrow = { ...closed, mask:0, inner:{0:[1.2,32] as [number,number]} };
    expect(depthHealth([bar,narrow,current], "5m", 960000)).toBeNull();
    expect(depthHealth([bar,{...closed, levels:null},current], "5m", 960000)).toEqual({kind:"missing"});
    expect(depthHealth([{ ...bar,z:[0.02] }],"5m",540000)).toBeNull();
  });
  it("uses candle time, exact price limits and theme colors, retaining individual overrides", () => {
    const d = mapPrefs({ depth: { colors: ["#112233", null, "broken"] } }).depth;
    const dark = mapZones(panel, "5m", d, "dark");
    const light = mapZones(panel, "5m", d, "light");
    expect(dark[0]).toMatchObject({ start: 300000, end: 600000, inner: 100, outer: 99.9, color: "#112233" });
    expect(light[0]).toEqual(dark[0]);
    expect(light[1].outer).toBeCloseTo(100.1);
    expect(light[1].color).not.toEqual(dark[1].color);
    expect(light[1].color).toBe(zoneColors("light", [])[3]);
    expect(mapZones(panel, "1h", { ...d, threshold: 4 }, "light")).toHaveLength(1);
    expect(mapZones(panel, "1h", { ...d, bands: [false] }, "dark")).toEqual([]);
    expect(mapZones(panel, "1h", { ...d, visible: false }, "dark")).toEqual([]);
    expect(mapZones(panel, null, d, "dark")).toEqual([]);
  });
  it("projects wall cells to their edges without shifting the first and last half-buckets", () => {
    expect(columnBounds([150, 250, 350])).toEqual([100, 400]);
    expect(columnBounds([150])).toEqual([149.5, 150.5]);
  });
  it("uses the displayed bucket, order size threshold and its own midpoint for a limit order", () => {
    const grid = {times:[150,250], cols:2, bins:2, priceMin:100,priceMax:102,
      grid:[[10,0],[1,8]], midpoints:[100.9,100.9],maxVal:10};
    expect(wallAt(grid,100,100.99,.2)).toEqual({volume:10,side:"bid",price:100.5});
    expect(wallAt(grid,100,100.01,.2)).toEqual({volume:10,side:"bid",price:100.5});
    expect(wallAt(grid,250,101.2,.2)).toEqual({volume:8,side:"ask",price:101.5});
    expect(wallAt(grid,250,100.4,.2)).toBeUndefined();
    expect(wallAt(grid,300,101.1,.2)).toBeUndefined();
    expect(wallAt(grid,250,102.2,.2)).toBeUndefined();
  });
  it("distinguishes trade counts, signed trades and volume", () => {
    const series = {
      times: [1, 3],
      buy: [5, 9],
      sell: [1, 2],
      trades: [61, 55],
      delta: [4, 7],
      cvd: [4, 11],
    };
    expect(histogram("volume", true, series, panel, "5m")?.values).toEqual([6, 17]);
    expect(histogram("delta", false, series, panel, "5m")?.values).toEqual([4, 7]);
    expect(histogram("trades", true, series, panel, "5m")?.values).toEqual([61, 116]);
    expect(histogram("tradeDelta", true, series, panel, "5m")).toEqual({
      step: 300000,
      times: [450000],
      values: [-11],
    });
    expect(histogram("tradeDelta", true, series, undefined, null)).toBeNull();
  });
});

function context() {
  const gradient = { addColorStop: vi.fn() };
  const ctx = {
    beginPath: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
    restore: vi.fn(),
    save: vi.fn(),
    fillRect: vi.fn(),
    fillText: vi.fn(),
    lineTo: vi.fn(),
    moveTo: vi.fn(),
    stroke: vi.fn(),
    createLinearGradient: vi.fn(() => gradient),
  };
  return { ctx, gradient, canvas: ctx as unknown as CanvasRenderingContext2D };
}
describe.each(["light", "dark"] as const)("drawing the unified map in %s mode", (theme) => {
  it("distinguishes observed-only zones and respects filters, including at the band boundary", () => {
    const bar = { ...panel.bars[0], mask:129, z:Array(14).fill(null), observed:{3:3, 10:-2.99} };
    const data: Panel = {exchange:"binance-futures", bars:[bar]};
    const d = mapPrefs().depth;
    const zones = mapZones(data, "5m", d, theme);
    expect(zones).toMatchObject([{inner:99.5, outer:99, volume:10, band:3, z:3, observed:true}]);
    expect(mapZones(data, "5m", {...d, observed:false}, theme)).toEqual([]);
    expect(mapZones(data, "5m", {...d, bands:d.bands.map((_,k)=>k!==3)}, theme)).toEqual([]);
    expect(mapZones(data, "5m", {...d, threshold:1}, theme)).toHaveLength(2);
    expect(mapPrefs({depth:{observed:false}}).depth.observed).toBe(false);
    const {ctx,canvas} = context();
    const hit = paintZones(canvas,zones,85,t=>t/1500,p=>100+(100-p)*100,computePlotLayout(960,450),{mx:225,my:170});
    expect(ctx.stroke).toHaveBeenCalled();
    expect(ctx.fillText).not.toHaveBeenCalled();
    expect(hit).toBe(zones[0]);
    expect(zoneSummary(zones[0],"ru").exact).toBe("≈10");
    expect(zoneSummary(zones[0],"en").compact).toBe("≈10");
  });
  it("draws only the gradients, including for the strongest visible bid and ask", () => {
    const { ctx, gradient, canvas } = context();
    const layout = computePlotLayout(960, 450);
    const zones = mapZones(panel, "5m", mapPrefs().depth, theme);
    paintZones(
      canvas,
      [...zones, { ...zones[0], z: 3 }, { ...zones[0], z: 8, start: -200000, end: 0 }],
      85,
      (t) => t / 1500,
      (p) => 200 + (100 - p) * 500,
      layout,
    );
    expect(gradient.addColorStop).toHaveBeenCalledWith(0, zones[0].color);
    expect(ctx.createLinearGradient).toHaveBeenCalledTimes(3);
    expect(ctx.fillText).not.toHaveBeenCalled();
    expect(ctx.fillRect).toHaveBeenCalledTimes(3);
    expect(ctx.restore).toHaveBeenCalledOnce();
  });
  it("uses only the zone under the pointer and clears it outside the painted rectangle", () => {
    const { canvas } = context();
    const layout = computePlotLayout(960, 450);
    const zones = mapZones(panel, "5m", mapPrefs().depth, theme);
    const hit = (mx: number, my: number) =>
      paintZones(
        canvas,
        zones,
        85,
        (t) => t / 1500,
        (p) => 200 + (100 - p) * 500,
        layout,
        { mx, my },
      );
    expect(hit(225, 210)).toEqual(zones[0]);
    expect(hit(225, 190)).toEqual(zones[1]);
    expect(hit(225, 251)).toBeUndefined();
    expect(hit(199, 205)).toBeUndefined();
    expect(hit(400, 205)).toBeUndefined();
  });
  it("formats compact and pinned order data in both languages and keeps zero distinct from missing volume", () => {
    const [buy, sell] = mapZones(panel, "5m", mapPrefs().depth, theme);
    expect(zoneSummary(buy, "ru")).toMatchObject({
      side: "На покупку", orders: "Заявки на покупку", range: "99,90 – 100,00",
      score: "+3,50σ", explanation: "На 3,50σ выше среднего за 30 свечей",
    });
    const sample = { ...sell, inner: 48708.87, outer: 48467.73, volume: 802390.1, z: -1.54 };
    const ru = zoneSummary(sample, "ru");
    expect(ru).toMatchObject({
      side: "На продажу", orders: "Заявки на продажу", score: "−1,54σ",
      explanation: "На 1,54σ ниже среднего за 30 свечей",
    });
    expect(ru.range.replace(/\s/g, " ")).toBe("48 467,73 – 48 708,87");
    expect(ru.compact?.replace(/\s/g, " ")).toBe("802,4 тыс.");
    expect(ru.exact?.replace(/\s/g, " ")).toBe("802 390,1");
    expect(zoneSummary(sample, "en")).toMatchObject({
      orders: "Sell orders", range: "48,467.73 – 48,708.87", exact: "802,390.1",
      compact: "802.4K", score: "−1.54σ", explanation: "1.54σ below the 30-bar average",
    });
    expect(zoneSummary({ ...buy, volume: 0 }, "en")).toMatchObject({ compact: "0", exact: "0" });
    expect(zoneSummary({ ...buy, volume: null }, "ru")).toMatchObject({ compact: null, exact: null });
  });
  it("keeps a one-pixel zone hoverable at low zoom without triggering outside the plot", () => {
    const { canvas } = context();
    const layout = computePlotLayout(960, 450);
    const [bid] = mapZones(panel, "5m", mapPrefs().depth, theme);
    const hit = (mx: number, my: number) =>
      paintZones(
        canvas,
        [bid],
        85,
        (t) => t / 3000,
        (p) => 200 + (100 - p),
        layout,
        { mx, my },
      );
    expect(hit(155, 200.8)).toEqual(bid);
    expect(hit(155, 201)).toBeUndefined();
    expect(hit(layout.plotX - 1, 200)).toBeUndefined();
  });
  it("keeps all lower indicators on the candle axis and highlights partial data", () => {
    const { ctx, canvas } = context();
    const layout = computePlotLayout(800, 420, 24, profileWidth(800));
    const series = {
      times: [450000, 750000],
      buy: [1, 3],
      sell: [3, 0],
      trades: [3, 2],
      delta: [-2, 3],
      cvd: [-2, 1],
    };
    const data = { ...panel, bars: [panel.bars[0], { ...panel.bars[0], t: 600000, mask: 0 }] };
    try {
      setChartTheme(theme);
      for (const mode of [
        "cvd",
        "trades",
        "delta",
        "volume",
        "tradeDelta",
        "imbalance",
        "one",
        "eight",
      ] as const) {
        const study = makeStudy(mode, false, series, data, "5m");
        expect(study.times).toEqual(series.times);
        const x = layout.plotX + layout.plotW * 0.75;
        paintStudy(canvas, study, theme, 800, 92, 300000, 900000, x, "empty");
        expect(ctx.rect).toHaveBeenLastCalledWith(layout.plotX, 0, layout.plotW, 92);
        expect(ctx.fillRect).toHaveBeenCalledWith(x, 0, 1, 92);
        expect(ctx.fillText.mock.calls.map((c) => c[0])).not.toContain("empty");
      }
      expect(ctx.fillText.mock.calls.map((c) => c[0])).toEqual(
        expect.arrayContaining(["≈70", "≈40", "8%", "-11"]),
      );
      expect(canvas.fillStyle).toBe(CHART_COLORS.down);
      paintStudy(
        canvas,
        makeStudy("cvd", false, series, data, "5m"),
        theme,
        800,
        92,
        0,
        120000,
        undefined,
        "empty",
      );
      expect(ctx.fillText.mock.calls.at(-1)?.[0]).toBe("empty");
    } finally {
      setChartTheme("dark");
    }
  });
  it("scales the side profile only by visible prices", () => {
    const { ctx, canvas } = context();
    paintProfile(
      canvas,
      [
        [100, -2],
        [110, 4],
        [210, 9999],
      ],
      60,
      200,
      (p) => p,
    );
    expect(ctx.fillRect.mock.calls.slice(1)).toEqual([
      [PADL + 30, 100, -14, 2],
      [PADL + 30, 110, 28, 2],
    ]);
  });
});
