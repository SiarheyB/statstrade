import type {
  IChartApi,
  ISeriesApi,
  ISeriesPrimitive,
  IPrimitivePaneRenderer,
  Time,
} from "lightweight-charts";
import {
  kinds,
  patternsLabels,
  isText,
  symbols,
  arrows,
  type Kind,
} from "./drawingTools";
import { alpha, defaultWidth, isLevel, lineColor } from "./drawingOptions";
import { segments, regression } from "./drawingGeometry";
import { fmt, position, retracements, type Bar, type Drawing } from "./market";

type Pixel = { x: number; y: number };
type Point = Drawing["a"];
export type Part = "a" | "b" | "body" | number;
type Hit = { item: Drawing; part: Part };
type Plot = {
  chart: IChartApi;
  price: ISeriesApi<
    "Candlestick" | "Bar" | "Line" | "Area" | "Baseline" | "Histogram"
  >;
};
type Screen = { width: number; height: number };
export const shapes = new Set<Kind>(
  kinds.filter(
    (k) =>
      !["Уровень", "Лонг", "Шорт", "Фибоначчи", "Диапазон", "Сигнал"].includes(
        k,
      ),
  ),
);
function candleIndex(bars: Bar[], time: number) {
  let lo = 0,
    hi = bars.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (bars[mid].time <= time) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}
export function candleAt(bars: Bar[], time: number) {
  return bars[candleIndex(bars, time)];
}
export function snap(
  p: Point,
  bars: Bar[],
  distanceTo: (value: number) => number = (value) => Math.abs(value - p.price),
  overlays: number[][] = [],
) {
  const index = candleIndex(bars, p.time);
  const b = bars[index];
  if (!b) return p;
  let best = p;
  let distance = Infinity;
  for (const price of [
    b.open,
    b.high,
    b.low,
    b.close,
    ...overlays.map((line) => line[index]),
  ]) {
    if (!Number.isFinite(price) || price <= 0) continue;
    const d = distanceTo(price);
    if (d < distance) {
      distance = d;
      best = { time: b.time, price };
    }
  }
  return best;
}
export function move(
  item: Drawing,
  part: Part,
  from: Point,
  to: Point,
): Drawing {
  if (item.locked) return item;
  const shift = (p: Point) => ({
    time: p.time + to.time - from.time,
    price: p.price + to.price - from.price,
  });
  const a = part === "a" ? to : part === "body" ? shift(item.a) : item.a;
  const b =
    part === "b" ? to : part === "body" && item.b ? shift(item.b) : item.b;
  const extra = item.extra?.map((p, i) =>
    part === "body" ? shift(p) : part === i ? to : p,
  );
  if ([a, b, ...(extra ?? [])].some((p) => p && (p.price <= 0 || p.time <= 0)))
    return item;
  if (b && (item.kind === "Луч" || item.kind === "Тренд") && a.time === b.time)
    return item;
  const result = { ...item, a, b, extra };
  if ((item.kind === "Лонг" || item.kind === "Шорт") && !position(result, 1))
    return item;
  return result;
}
function distance(a: Pixel, b: Pixel) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
export function hitPart(
  kind: Drawing["kind"],
  p: Pixel,
  a: Pixel,
  b?: Pixel,
  extra: Pixel[] = [],
): Part | null {
  if (distance(a, p) <= 9) return "a";
  if (b && distance(b, p) <= 9) return "b";
  if (kind !== "Кисть" && kind !== "Маркер") {
    const index = extra.findIndex((q) => distance(p, q) <= 8);
    if (index >= 0) return index;
  }
  if (kind === "Вертикаль") return Math.abs(a.x - p.x) < 6 ? "body" : null;
  if (kind === "Текст") return null;
  if (shapes.has(kind) && kind !== "Прямоугольник") {
    if (!b && kind !== "Горизонтальный луч" && kind !== "Перекрещенные линии")
      return p.x > a.x && p.x < a.x + 70 && Math.abs(a.y - p.y) < 18
        ? "body"
        : null;
    for (const [u, v] of segments(
      kind,
      a,
      b,
      extra,
      Math.max(p.x + 10, 1),
      Math.max(p.y + 10, 1),
    )) {
      const dx = v.x - u.x,
        dy = v.y - u.y;
      const t = Math.max(
        0,
        Math.min(
          1,
          ((p.x - u.x) * dx + (p.y - u.y) * dy) / (dx * dx + dy * dy || 1),
        ),
      );
      if (distance(p, { x: u.x + t * dx, y: u.y + t * dy }) < 6) return "body";
    }
    return null;
  }
  if (!b) return Math.abs(a.y - p.y) < 6 ? "body" : null;
  if (kind === "Прямоугольник") {
    const edgeX = Math.min(Math.abs(a.x - p.x), Math.abs(b.x - p.x));
    const edgeY = Math.min(Math.abs(a.y - p.y), Math.abs(b.y - p.y));
    if (
      (edgeX < 6 && (p.y - a.y) * (p.y - b.y) <= 0) ||
      (edgeY < 6 && (p.x - a.x) * (p.x - b.x) <= 0)
    )
      return "body";
    return null;
  }
  return Math.abs(a.y - p.y) < 6 ? "a" : Math.abs(b.y - p.y) < 6 ? "b" : null;
}

function strokeStyle(ctx: CanvasRenderingContext2D, d: Drawing) {
  ctx.strokeStyle = alpha(lineColor(d), d.opacity);
  ctx.lineWidth = d.width ?? defaultWidth(d);
  if (d.dash === "dashed") ctx.setLineDash([6, 4]);
  if (d.dash === "dotted") ctx.setLineDash([ctx.lineWidth, 3]);
}
function font(d: Drawing, size: number, bold = false) {
  return (
    (d.italic ? "italic " : "") +
    ((d.bold ?? bold) ? "600 " : "") +
    (d.fontSize ?? size) +
    "px system-ui"
  );
}
function caption(
  ctx: CanvasRenderingContext2D,
  d: Drawing,
  a: Pixel,
  b: Pixel | undefined,
  size: Screen,
) {
  if (
    !d.text ||
    isText(d.kind) ||
    symbols.some((k) => k === d.kind) ||
    d.kind === "Ценовая метка" ||
    arrows.slice(2).some((k) => k === d.kind)
  )
    return;
  const align = d.align ?? "center";
  const left = isLevel(d) ? 0 : b ? Math.min(a.x, b.x) : a.x;
  const right =
    isLevel(d) || d.kind === "Горизонтальный луч"
      ? size.width
      : b
        ? Math.max(a.x, b.x)
        : a.x;
  const x =
    align === "center"
      ? (left + right) / 2
      : align === "left"
        ? left + 6
        : right - 6;
  const y =
    b && b.x !== a.x ? a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x) : a.y;
  ctx.font = font(d, 13);
  ctx.fillStyle = alpha(d.textColor ?? lineColor(d), d.textOpacity);
  ctx.textAlign = align;
  const h = (d.fontSize ?? 13) + 3;
  const lines = d.text.split("\n");
  const top =
    d.valign === "middle"
      ? y - (lines.length * h) / 2
      : d.valign === "bottom"
        ? y + 4
        : y - lines.length * h - 4;
  ctx.textBaseline = "top";
  lines.forEach((text, i) => ctx.fillText(text, x, top + i * h, size.width));
}
export function paint(
  ctx: CanvasRenderingContext2D,
  size: Screen,
  d: Drawing,
  a: Pixel,
  b: Pixel | undefined,
  selected: boolean,
  extra: Pixel[] = [],
  image?: HTMLImageElement,
) {
  const color = lineColor(d);
  ctx.save();
  strokeStyle(ctx, d);
  ctx.fillStyle = alpha(
    d.textColor ?? color,
    d.textOpacity ?? (isText(d.kind) ? d.opacity : undefined),
  );
  ctx.beginPath();
  if (isLevel(d)) {
    ctx.moveTo(0, a.y);
    ctx.lineTo(size.width, a.y);
    ctx.stroke();
  } else if (d.kind === "Прямоугольник" && b) {
    ctx.fillStyle = alpha(d.fillColor ?? color, d.fillOpacity ?? 15);
    ctx.fillRect(a.x, a.y, b.x - a.x, b.y - a.y);
    ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
  } else if (d.kind === "Вертикаль") {
    ctx.moveTo(a.x, 0);
    ctx.lineTo(a.x, size.height);
    ctx.stroke();
  } else if (d.kind === "Изображение" && image?.naturalWidth) {
    ctx.globalAlpha = (d.opacity ?? 100) / 100;
    ctx.drawImage(
      image,
      a.x,
      a.y,
      image.naturalWidth / 2,
      image.naturalHeight / 2,
    );
  } else if (d.kind === "Таблица") {
    const rows = (d.text ?? "")
      .split("|")
      .slice(0, 20)
      .map((row) => row.split(";").slice(0, 10));
    ctx.font = font(d, 12);
    rows.forEach((row, i) =>
      row.forEach((cell, j) => {
        ctx.strokeRect(a.x + j * 86, a.y + i * 22, 86, 22);
        ctx.fillText(cell, a.x + j * 86 + 4, a.y + i * 22 + 16, 78);
      }),
    );
  } else if (
    isText(d.kind) ||
    d.kind === "Ценовая метка" ||
    symbols.some((k) => k === d.kind) ||
    arrows.slice(2).some((k) => k === d.kind)
  ) {
    const at = b ?? a;
    const glyph: Partial<Record<Kind, string>> = {
      "Стрелка вверх": "↑",
      "Стрелка вниз": "↓",
      "Стрелка влево": "←",
      "Стрелка вправо": "→",
      Смайлик: "🙂",
      Значок: "★",
      Эмодзи: "👍",
      Стикер: "🚀",
    };
    const prefix: Partial<Record<Kind, string>> = {
      Комментарий: "💬 ",
      Булавка: "📌 ",
      Заметка: "▤ ",
      Флажок: "⚑ ",
      "Публикация X": "𝕏 ",
      "Идея TradingView": "💡 ",
      "Заметка к цене": fmt(d.a.price) + " · ",
      "Ценовая метка": fmt(d.a.price),
    };
    const text = (prefix[d.kind] ?? "") + (d.text || glyph[d.kind] || "");
    ctx.font = font(d, glyph[d.kind] ? 23 : 14, true);
    if (b) {
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.beginPath();
    }
    if (prefix[d.kind] || d.kind === "Выноска") {
      ctx.fillStyle = color + "36";
      ctx.fillRect(
        at.x + 3,
        at.y - 24,
        Math.min(text.length * 9 + 10, 330),
        23,
      );
      ctx.fillStyle = alpha(
        d.textColor ?? color,
        d.textOpacity ?? (isText(d.kind) ? d.opacity : undefined),
      );
    }
    text.split("\n").forEach((row, i) => {
      const y = at.y - 7 + i * ((d.fontSize ?? 14) + 3);
      if (row.length < 36) ctx.fillText(row, at.x + 7, y);
      else ctx.fillText(row, at.x + 7, y, 340);
    });
    ctx.arc(a.x, a.y, 3, 0, Math.PI * 2);
    ctx.fill();
  } else if (shapes.has(d.kind) || d.kind === "Диапазон") {
    if (d.kind === "Маркер") {
      ctx.globalAlpha = 0.4;
    }
    if (d.kind === "Кисть" || d.kind === "Маркер") ctx.lineCap = "round";
    const lines = segments(d.kind, a, b, extra, size.width, size.height);
    for (const [p, q] of lines) {
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(q.x, q.y);
    }
    ctx.stroke();
    if (b) {
      const label = patternsLabels[d.kind];
      const pts = [a, b, ...extra];
      ctx.font = font(d, 12);
      if (label)
        pts.forEach((p, i) => ctx.fillText(label[i] ?? "", p.x + 4, p.y - 7));
      if (d.kind === "Призрачная лента" || d.kind === "Проекция баров") {
        for (const [p, q] of lines) {
          ctx.fillStyle = q.y <= p.y ? "#13b39899" : "#f2587099";
          ctx.fillRect(q.x - 3, p.y, 6, q.y - p.y || 1);
        }
      }
      if (d.kind === "Угол тренда") {
        const angle = Math.atan2(a.y - b.y, b.x - a.x);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(a.x + 45, a.y);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(a.x, a.y, 23, 0, -angle, angle > 0);
        ctx.stroke();
        ctx.fillText(
          ((angle * 180) / Math.PI).toFixed(1) + "°",
          a.x + 30,
          a.y - 4,
        );
      }
      if (
        d.b &&
        [
          "Линия данных",
          "Диапазон",
          "Диапазон цен",
          "Диапазон дат",
          "Прогноз",
        ].includes(d.kind)
      ) {
        const delta = d.b.price - d.a.price;
        const diff =
          fmt(delta) + " (" + ((delta / d.a.price) * 100).toFixed(2) + "%)";
        const time = Math.round((d.b.time - d.a.time) / 60) + " мин";
        ctx.fillText(
          d.kind === "Диапазон дат"
            ? time
            : d.kind === "Диапазон цен"
              ? diff
              : diff + " · " + time,
          (a.x + b.x) / 2,
          (a.y + b.y) / 2 - 8,
        );
      }
    }
  }
  caption(ctx, d, a, b, size);
  if (selected) {
    if (d.dash) ctx.setLineDash([]);
    ctx.strokeStyle = "#2962ff";
    ctx.lineWidth = 1.5;
    ctx.fillStyle = d.locked ? color : "#101722";
    for (const point of [
      a,
      b,
      ...(d.kind === "Кисть" || d.kind === "Маркер" ? [] : extra),
    ])
      if (point) {
        ctx.beginPath();
        ctx.arc(point.x, point.y, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
  }
  ctx.restore();
}

export function layer(
  plot: Plot,
  bars: () => Bar[],
  items: Drawing[],
  selected?: Drawing,
  colors = { up: "#13b398", down: "#f25870" },
) {
  const { price, chart } = plot;
  function project(p: Point): Pixel | undefined {
    const bar = candleAt(bars(), p.time);
    if (!bar) return;
    const x = chart.timeScale().timeToCoordinate(bar.time),
      y = price.priceToCoordinate(p.price);
    if (x != null && y != null) return { x, y };
  }
  function projectAll(d: Drawing) {
    const fixed = d.fixed && chart.paneSize(0);
    const a =
      fixed && d.fixed
        ? { x: d.fixed.x * fixed.width, y: d.fixed.y * fixed.height }
        : (project(d.a) ??
          (isLevel(d) && price.priceToCoordinate(d.a.price) != null
            ? { x: 12, y: price.priceToCoordinate(d.a.price)! }
            : undefined));
    const b = d.b && project(d.b);
    const extra = d.extra?.map(project).filter((v): v is Pixel => !!v) ?? [];
    return { a, b, extra };
  }
  function find(p: Pixel): Hit | undefined {
    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i],
        { a, b, extra } = projectAll(item);
      if (!a) continue;
      const at = b ?? a;
      const image = images.get(item);
      if (
        image &&
        p.x >= a.x &&
        p.x <= a.x + image.naturalWidth / 2 &&
        p.y >= a.y &&
        p.y <= a.y + image.naturalHeight / 2
      )
        return { item, part: "body" };
      if (
        isText(item.kind) &&
        p.x >= at.x &&
        p.x <=
          at.x +
            Math.min(
              340,
              (item.text?.length ?? 0) * (item.fontSize ?? 14) * 0.7 + 12,
            ) &&
        p.y <=
          at.y +
            ((item.text ?? "").split("\n").length - 1) *
              ((item.fontSize ?? 14) + 3) &&
        p.y >= at.y - (item.fontSize ?? 14) - 10
      )
        return { item, part: "body" };
      if (
        item.kind === "Фибоначчи" &&
        retracements(item).some(
          ({ value }) =>
            Math.abs((price.priceToCoordinate(value) ?? Infinity) - p.y) < 5,
        ) &&
        distance(a, p) > 9 &&
        (!b || distance(b, p) > 9)
      )
        return { item, part: "body" };
      const part = hitPart(item.kind, p, a, b, extra);
      if (part !== null) return { item, part };
    }
  }
  let redraw = () => {};
  let preview: Drawing | undefined;
  let active: Drawing | undefined;
  const images = new Map<Drawing, HTMLImageElement>();
  for (const item of items)
    if (item.image) {
      const img = new Image();
      img.onload = () => redraw();
      img.src = item.image;
      images.set(item, img);
    }
  const renderer: IPrimitivePaneRenderer = {
    draw(target) {
      target.useMediaCoordinateSpace(({ context: ctx, mediaSize: size }) => {
        function render(d: Drawing, focus: boolean, original = d) {
          const { a, b, extra } = projectAll(d);
          if (!a) return;
          // Paint price levels in the same ordered pass as shapes; the chart
          // series only provides their labels on the scale.
          const horizontal = (value: number, color: string) => {
            const y = price.priceToCoordinate(value);
            if (y == null) return;
            ctx.save();
            strokeStyle(ctx, d);
            ctx.strokeStyle = alpha(color, d.opacity);
            ctx.beginPath();
            ctx.moveTo(0, y);
            ctx.lineTo(size.width, y);
            ctx.stroke();
            ctx.restore();
          };
          if (d.kind === "Фибоначчи" || d.kind === "Диапазон") {
            for (const { value } of retracements(d))
              horizontal(value, lineColor(d));
          }
          const pos = position(d, 1);
          if (pos && d.b) {
            horizontal(d.a.price, lineColor(d));
            horizontal(d.b.price, colors.down);
            horizontal(pos.target, colors.up);
          }
          if (
            [
              "Привязанный VWAP",
              "Привязанный профиль объёма",
              "Профиль объёма фиксированного диапазона",
              "Проекция баров",
              "Регрессионный тренд",
            ].includes(d.kind)
          ) {
            const end = d.b?.time ?? Infinity;
            const range = bars().filter(
              (bar) =>
                bar.time >= Math.min(d.a.time, end) &&
                bar.time <= Math.max(d.a.time, end),
            );
            if (!range.length) return;
            if (d.kind === "Регрессионный тренд") {
              const [p, q, ...edges] = regression(
                range
                  .map((bar) => project({ time: bar.time, price: bar.close }))
                  .filter((v): v is Pixel => !!v),
              );
              if (p && q) paint(ctx, size, d, p, q, focus, edges);
              return;
            }
            ctx.save();
            strokeStyle(ctx, d);
            ctx.fillStyle = alpha(lineColor(d), (d.opacity ?? 100) * 0.53);
            ctx.beginPath();
            if (d.kind === "Привязанный VWAP") {
              let volume = 0,
                total = 0;
              for (const bar of range) {
                volume += bar.volume;
                total += ((bar.high + bar.low + bar.close) * bar.volume) / 3;
                const p = project({
                  time: bar.time,
                  price: volume ? total / volume : bar.close,
                });
                if (p) ctx.lineTo(p.x, p.y);
              }
            } else if (d.kind === "Проекция баров" && b) {
              const step = chart.timeScale().options().barSpacing;
              const y0 = price.priceToCoordinate(range[0].open) ?? 0;
              range.forEach((bar, i) => {
                const x = b.x + (i + 1) * step;
                const y = (n: number) =>
                  b.y + (price.priceToCoordinate(n) ?? 0) - y0;
                ctx.moveTo(x, y(bar.low));
                ctx.lineTo(x, y(bar.high));
                ctx.fillRect(
                  x - step * 0.32,
                  y(bar.open),
                  step * 0.64,
                  y(bar.close) - y(bar.open) || 1,
                );
              });
            } else {
              const lo = range.reduce((v, r) => Math.min(v, r.low), Infinity),
                hi = range.reduce((v, r) => Math.max(v, r.high), 0);
              const step = (hi - lo) / 32 || 1;
              const bins = Array<number>(32).fill(0);
              for (const r of range) {
                const first = Math.min(31, Math.floor((r.low - lo) / step)),
                  last = Math.min(31, Math.floor((r.high - lo) / step));
                for (let i = first; i <= last; i++)
                  bins[i] += r.volume / (last - first + 1);
              }
              const max = Math.max(...bins) || 1;
              const width = Math.min(160, Math.abs((b?.x ?? size.width) - a.x));
              bins.forEach((v, i) => {
                const y = price.priceToCoordinate(lo + i * step),
                  end = price.priceToCoordinate(lo + (i + 1) * step);
                if (y != null && end != null)
                  ctx.fillRect(
                    Math.min(a.x, b?.x ?? a.x),
                    y,
                    (width * v) / max,
                    end - y,
                  );
              });
            }
            ctx.stroke();
            ctx.restore();
            if (!focus) {
              ctx.save();
              caption(ctx, d, a, b, size);
              ctx.restore();
              return;
            }
          }
          paint(ctx, size, d, a, b, focus, extra, images.get(original));
        }
        if (preview && !active) render(preview, true);
        for (const item of items)
          render(
            item === active && preview ? preview : item,
            item === selected || item === active,
            item,
          );
      });
    },
  };
  const views = [{ renderer: () => renderer }];
  const primitive: ISeriesPrimitive<Time> = {
    attached(p) {
      redraw = p.requestUpdate;
    },
    paneViews: () => views,
  };
  price.attachPrimitive(primitive);
  return {
    find,
    preview(item?: Drawing, d?: Drawing) {
      if (!item && !d && !active && !preview) return;
      active = item;
      preview = d;
      redraw();
    },
    remove() {
      images.forEach((img) => {
        img.onload = null;
      });
      price.detachPrimitive(primitive);
    },
  };
}
