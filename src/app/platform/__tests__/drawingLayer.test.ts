import { it, expect, vi } from "vitest";
import { candleAt, move, hitPart, paint, snap, layer } from "../drawingLayer";
import { history, type Drawing } from "../market";
const bars = history([
  [60000, 100, 110, 95, 103, 10],
  [120000, 103, 112, 101, 108, 5],
]);
const a = { price: 100, time: 60 },
  b = { price: 95, time: 120 };
const line: Drawing = { kind: "Тренд", a, b };
const start = { x: 20, y: 10 },
  end = { x: 60, y: 50 };
it("projects to a preceding candle and snaps to the closest OHLC value", () => {
  expect(candleAt(bars, 59)).toBeUndefined();
  expect(candleAt(bars, 119)).toBe(bars[0]);
  expect(candleAt(bars, 120)).toBe(bars[1]);
  expect(snap({ time: 120, price: 107 }, bars)).toEqual({
    time: 120,
    price: 108,
  });
  expect(snap({ time: 1, price: 107 }, bars)).toEqual({ time: 1, price: 107 });
});
it("moves endpoints and whole shapes, preserving valid stops, timestamps and locks", () => {
  const to = { price: 105, time: 180 };
  expect(move(line, "a", a, to)).toMatchObject({ a: to, b });
  expect(move(line, "b", b, to)).toMatchObject({ a, b: to });
  expect(move(line, "body", a, to)).toMatchObject({
    a: to,
    b: { price: 100, time: 240 },
  });
  expect(move(line, "a", a, b)).toBe(line);
  expect(move(line, "body", a, { price: 1, time: 60 })).toBe(line);
  const locked = { ...line, locked: true };
  expect(move(locked, "body", a, to)).toBe(locked);
  const long: Drawing = { ...line, kind: "Лонг" };
  expect(move(long, "b", b, to)).toBe(long);
});
it("distinguishes a ray, a segment, edge handles and empty rectangle interior", () => {
  expect(hitPart("Тренд", start, start, end)).toBe("a");
  expect(hitPart("Луч", end, start, end)).toBe("b");
  expect(hitPart("Тренд", { x: 100, y: 90 }, start, end)).toBeNull();
  expect(hitPart("Луч", { x: 100, y: 90 }, start, end)).toBe("body");
  expect(hitPart("Прямоугольник", { x: 40, y: 30 }, start, end)).toBeNull();
  expect(hitPart("Прямоугольник", { x: 40, y: 10 }, start, end)).toBe("body");
  expect(hitPart("Вертикаль", { x: 20, y: 70 }, start)).toBe("body");
  expect(hitPart("Уровень", { x: 100, y: 10 }, start)).toBe("body");
  expect(hitPart("Текст", { x: 100, y: 10 }, start)).toBeNull();
  expect(hitPart("Шорт", { x: 100, y: 50 }, start, end)).toBe("b");
});
function context() {
  const ctx = document.createElement("canvas").getContext("2d")!;
  return Object.assign(ctx, {
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    stroke: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
    fillText: vi.fn(),
  });
}
it("renders annotations with the chart, including a reverse rectangle and a clipped ray", () => {
  const ctx = context(),
    size = { width: 200, height: 100 };
  paint(ctx, size, { ...line, kind: "Луч" }, start, end, false);
  expect(ctx.lineTo).toHaveBeenCalledWith(200, 190);
  paint(ctx, size, { ...line, kind: "Прямоугольник" }, end, start, true);
  expect(ctx.fillRect).toHaveBeenCalledWith(60, 50, -40, -40);
  paint(ctx, size, { kind: "Текст", a, text: "ABC" }, start, undefined, false);
  expect(ctx.fillText).toHaveBeenCalledWith("ABC", 27, 3);
  paint(ctx, size, { kind: "Вертикаль", a }, start, undefined, false);
  expect(ctx.lineTo).toHaveBeenCalledWith(20, 100);
  expect(ctx.restore).toHaveBeenCalledTimes(4);
});
it("uses the topmost object and paints previews without mutating saved anchors", () => {
  const ctx = context(),
    redraw = vi.fn();
  const attachPrimitive = vi.fn(),
    detachPrimitive = vi.fn();
  const plot = {
    chart: { timeScale: () => ({ timeToCoordinate: (time: number) => time }) },
    price: {
      priceToCoordinate: (n: number) => n,
      attachPrimitive,
      detachPrimitive,
    },
  };
  const rect: Drawing = { ...line, kind: "Прямоугольник" };
  const l = layer(plot as unknown as Parameters<typeof layer>[0], () => bars, [
    line,
    rect,
  ]);
  expect(l.find({ x: 60, y: 100 })?.item).toBe(rect);
  expect(l.find({ x: 500, y: 300 })).toBeUndefined();
  const primitive = attachPrimitive.mock.calls[0][0];
  primitive.attached({ requestUpdate: redraw });
  const render = () =>
    primitive
      .paneViews()[0]
      .renderer()
      .draw({
        useMediaCoordinateSpace: (fn: (p: object) => void) =>
          fn({ context: ctx, mediaSize: { width: 200, height: 100 } }),
      });
  l.preview(rect, { ...rect, b: { time: 120, price: 135 } });
  render();
  expect(ctx.fillRect).toHaveBeenCalledWith(60, 100, 60, 35);
  expect(rect.b).toEqual(b);
  l.preview(undefined, { kind: "Текст", a, text: "preview" });
  render();
  expect(ctx.fillText).toHaveBeenCalledWith("preview", 67, 93);
  expect(redraw).toHaveBeenCalledTimes(2);
  l.remove();
  expect(detachPrimitive).toHaveBeenCalledWith(primitive);
});

it("позволяет двигать третью опорную точку канала", () => {
  const item: Drawing = {
    ...line,
    kind: "Параллельный канал",
    extra: [{ price: 145, time: 60 }],
  };
  const plot = {
    chart: { timeScale: () => ({ timeToCoordinate: (t: number) => t }) },
    price: { priceToCoordinate: (v: number) => v, attachPrimitive: vi.fn() },
  };
  const overlay = layer(
    plot as unknown as Parameters<typeof layer>[0],
    () => bars,
    [item],
  );
  const hit = overlay.find({ x: 60, y: 145 });
  expect(hit?.part).toBe(0);
  expect(move(item, hit!.part, item.extra![0], b).extra).toEqual([b]);
});

it("рисует каждый тип объекта на холсте с конечными координатами", async () => {
  const { kinds, pointCount } = await import("../drawingTools");
  const data = history(
    Array.from({ length: 10 }, (_, i) => [
      (i + 1) * 60000,
      100,
      110,
      95,
      100 + i,
      100 + i,
    ]),
  );
  const anchors = data.map((bar, i) => ({
    time: bar.time,
    price: 90 + i + (i % 2) * 18,
  }));
  for (const kind of kinds) {
    const [a, b, ...extra] = anchors.slice(0, pointCount(kind));
    const ctx = Object.assign(context(), { drawImage: vi.fn() });
    const attachPrimitive = vi.fn();
    const plot = {
      chart: {
        timeScale: () => ({
          timeToCoordinate: (n: number) => n / 3,
          options: () => ({ barSpacing: 20 }),
        }),
      },
      price: {
        priceToCoordinate: (v: number) => v,
        attachPrimitive,
        detachPrimitive: vi.fn(),
      },
    };
    const item: Drawing = { kind, a, b, extra, text: "demo" };
    if (kind === "Лонг" && b) item.b = { ...b, price: a.price - 5 };
    if (kind === "Изображение") item.image = "data:image/png;base64,AA==";
    const size = vi
      .spyOn(HTMLImageElement.prototype, "naturalWidth", "get")
      .mockReturnValue(50);
    const overlay = layer(
      plot as unknown as Parameters<typeof layer>[0],
      () => data,
      [item],
    );
    try {
      attachPrimitive.mock.calls[0][0]
        .paneViews()[0]
        .renderer()
        .draw({
          useMediaCoordinateSpace: (fn: (obj: object) => void) =>
            fn({ context: ctx, mediaSize: { width: 300, height: 180 } }),
        });
      const commands = [
        ctx.lineTo,
        ctx.fillText,
        ctx.strokeRect,
        ctx.fillRect,
        ctx.drawImage,
      ].flatMap((f) => f.mock.calls);
      expect(commands.length, kind).toBeGreaterThan(0);
      for (const n of commands.flat())
        if (typeof n === "number") expect(Number.isFinite(n), kind).toBe(true);
    } finally {
      overlay.remove();
      size.mockRestore();
    }
  }
});

it("рисует уровень с заданной толщиной, пунктиром и подписью справа", () => {
  const ctx = Object.assign(context(), { setLineDash: vi.fn() });
  paint(
    ctx,
    { width: 200, height: 100 },
    {
      kind: "Уровень",
      a,
      text: "Вход",
      color: "#ff9800",
      textColor: "#2962ff",
      width: 3,
      dash: "dotted",
      align: "right",
      fontSize: 14,
    },
    start,
    undefined,
    false,
  );
  expect(ctx.setLineDash).toHaveBeenCalledWith([3, 3]);
  expect(ctx.moveTo).toHaveBeenCalledWith(0, 10);
  expect(ctx.lineTo).toHaveBeenCalledWith(200, 10);
  expect(ctx.fillText).toHaveBeenCalledWith(
    "Вход",
    194,
    expect.any(Number),
    200,
  );
});
