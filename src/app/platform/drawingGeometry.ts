import { forks, patternsLabels, cycles, type Kind } from "./drawingTools";
export type Pixel = { x: number; y: number };
type Segment = [Pixel, Pixel];
const mid = (a: Pixel, b: Pixel) => ({
  x: (a.x + b.x) / 2,
  y: (a.y + b.y) / 2,
});
const offset = (p: Pixel, a: Pixel, b: Pixel) => ({
  x: p.x + b.x - a.x,
  y: p.y + b.y - a.y,
});
export function segments(
  kind: Kind,
  a: Pixel,
  b: Pixel | undefined,
  extra: Pixel[],
  width: number,
  height: number,
): Segment[] {
  const [c, d] = extra;
  const horizontal: Segment = [
    { x: 0, y: a.y },
    { x: width, y: a.y },
  ];
  const vertical: Segment = [
    { x: a.x, y: 0 },
    { x: a.x, y: height },
  ];
  if (kind === "Горизонтальный луч") return [[a, horizontal[1]]];
  if (kind === "Перекрещенные линии") return [horizontal, vertical];
  if (!b) return [];
  function ray(p: Pixel, q: Pixel, both = false): Segment {
    const dx = q.x - p.x,
      dy = q.y - p.y;
    const at = (t: number) => ({ x: p.x + t * dx, y: p.y + t * dy });
    const end = dx
      ? ((dx > 0 ? width : 0) - p.x) / dx
      : dy
        ? ((dy > 0 ? height : 0) - p.y) / dy
        : 1;
    return [
      both
        ? at(
            dx
              ? ((dx > 0 ? 0 : width) - p.x) / dx
              : dy
                ? ((dy > 0 ? 0 : height) - p.y) / dy
                : 0,
          )
        : p,
      at(Math.max(1, end)),
    ];
  }
  if (kind === "Удлинённая линия") return [ray(a, b, true)];
  if (kind === "Луч") return [ray(a, b)];
  const dx = b.x - a.x,
    dy = b.y - a.y;
  const radius = Math.hypot(dx, dy),
    angle = Math.atan2(dy, dx);
  const fib = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.272, 1.618, 2.618];
  const polar = (r: number, t: number) => ({
    x: a.x + r * Math.cos(t),
    y: a.y + r * Math.sin(t),
  });
  const chain = (ps: Pixel[]): Segment[] =>
    ps.slice(1).map((p, i) => [ps[i], p]);
  const curve = (fn: (t: number) => Pixel, n = 80) =>
    chain(Array.from({ length: n + 1 }, (_, i) => fn(i / n)));
  const join = (p: Pixel, q: Pixel, t: number) => ({
    x: p.x + (q.x - p.x) * t,
    y: p.y + (q.y - p.y) * t,
  });
  const points = [a, b, ...extra];
  const path = chain(points);
  if (patternsLabels[kind]) {
    if (kind === "Паттерн Треугольник" && points.length >= 4)
      path.push([a, points[2]], [b, points[3]]);
    if ((kind === "Паттерн XABCD" || kind === "Паттерн Сайфер") && c && d) {
      path.push([a, c], [b, d]);
      if (points[4]) path.push([kind === "Паттерн Сайфер" ? a : c, points[4]]);
    }
    if (kind === "Голова и плечи" && points[4])
      path.push([points[2], points[4]]);
    return path;
  }
  if (
    ["Ломаная", "Маркер", "Траектория", "Призрачная лента", "Кисть"].includes(
      kind,
    )
  )
    return path;
  if (kind === "Окружность" || kind === "Эллипс")
    return curve((t) =>
      kind === "Окружность"
        ? polar(radius, t * 2 * Math.PI)
        : {
            x: a.x + dx * Math.cos(t * 2 * Math.PI),
            y: a.y + dy * Math.sin(t * 2 * Math.PI),
          },
    );
  if (kind === "Кривая" && c)
    return curve((t) => join(join(a, b, t), join(b, c, t), t));
  if (kind === "Двойная кривая" && d)
    return curve((t) =>
      join(
        join(join(a, b, t), join(b, c, t), t),
        join(join(b, c, t), join(c, d, t), t),
        t,
      ),
    );
  if (kind === "Дуга" && c) {
    const u = c.x - a.x,
      v = c.y - a.y,
      det = 2 * (dx * v - dy * u);
    if (Math.abs(det) < 0.01) return path;
    const x = a.x + (radius ** 2 * v - (u * u + v * v) * dy) / det,
      y = a.y + ((u * u + v * v) * dx - radius ** 2 * u) / det;
    const r = Math.hypot(x - a.x, y - a.y),
      start = Math.atan2(a.y - y, a.x - x);
    const end = Math.atan2(c.y - y, c.x - x) - start;
    const arc = end + (end * det < 0 ? Math.sign(det) * Math.PI * 2 : 0);
    return curve((t) => ({
      x: x + r * Math.cos(start + t * arc),
      y: y + r * Math.sin(start + t * arc),
    }));
  }
  if (kind === "Повёрнутый прямоугольник" && c && radius) {
    const f = ((c.y - a.y) * dx - (c.x - a.x) * dy) / radius ** 2;
    const r = { x: a.x - f * dy, y: a.y + f * dx };
    return chain([a, b, offset(r, a, b), r, a]);
  }
  if (kind === "Диапазон") {
    const u = { x: a.x, y: b.y },
      v = { x: b.x, y: a.y };
    return [
      [a, u],
      [u, b],
      [b, v],
      [v, a],
      [a, b],
    ];
  }
  if (kind === "Диапазон цен" || kind === "Диапазон дат") {
    const p = kind === "Диапазон цен" ? { x: a.x, y: b.y } : { x: b.x, y: a.y };
    const cap = (p: Pixel): Segment =>
      kind === "Диапазон цен"
        ? [
            { x: p.x - 6, y: p.y },
            { x: p.x + 6, y: p.y },
          ]
        : [
            { x: p.x, y: p.y - 6 },
            { x: p.x, y: p.y + 6 },
          ];
    return [[a, p], cap(a), cap(p)];
  }
  if (kind === "Расширение Фибоначчи по тренду" && c)
    return [
      ...path,
      ...fib.map((f): Segment => [
        { x: c.x, y: c.y + dy * f },
        { x: width, y: c.y + dy * f },
      ]),
    ];
  if (kind === "Канал Фибоначчи" && c)
    return fib.map((f) => [join(a, c, f), offset(join(a, c, f), a, b)]);
  if (
    kind === "Временные зоны Фибоначчи" ||
    kind === "Время Фибоначчи по тренду"
  ) {
    const origin = kind === "Временные зоны Фибоначчи" ? a : (c ?? b);
    return (
      kind === "Временные зоны Фибоначчи"
        ? [0, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89]
        : fib
    ).map((f) => [
      { x: origin.x + dx * f, y: 0 },
      { x: origin.x + dx * f, y: height },
    ]);
  }
  if (
    kind === "Скоростной веер Фибоначчи" ||
    kind === "Веер Ганна" ||
    kind === "Веер вил"
  ) {
    const factors =
      kind === "Веер Ганна" ? [0.125, 0.25, 1 / 3, 0.5, 1, 2, 3, 4, 8] : fib;
    return factors.map((f) =>
      ray(
        a,
        kind === "Веер вил" && c ? join(b, c, f) : { x: b.x, y: a.y + dy * f },
      ),
    );
  }
  if (kind === "Спираль Фибоначчи")
    return curve(
      (t) => polar(radius * 1.618 ** (t * 12 - 8), angle + t * Math.PI * 6),
      220,
    );
  if (
    (kind === "Сектор" && c) ||
    (kind === "Клин Фибоначчи" && c) ||
    kind === "Окружности Фибоначчи" ||
    kind === "Скоростные дуги Фибоначчи"
  ) {
    const arc = c
      ? Math.atan2(c.y - a.y, c.x - a.x) - angle
      : kind === "Окружности Фибоначчи"
        ? Math.PI * 2
        : Math.PI;
    const start =
      kind === "Скоростные дуги Фибоначчи" ? angle - Math.PI / 2 : angle;
    const arcs = (kind === "Сектор" ? [1] : fib.slice(1)).flatMap((f) =>
      curve((t) => polar(radius * f, start + arc * t)),
    );
    if (c) arcs.push([a, b], [a, polar(radius, angle + arc)]);
    return arcs;
  }
  if (kind.includes("Ганна")) {
    const size =
      kind === "Фиксированный квадрат Ганна"
        ? Math.sign(dy || 1) * Math.abs(dx)
        : dy;
    const result: Segment[] = [];
    for (let i = 0; i <= 8; i++) {
      const x = a.x + (dx * i) / 8,
        y = a.y + (size * i) / 8;
      result.push(
        [
          { x, y: a.y },
          { x, y: a.y + size },
        ],
        [
          { x: a.x, y },
          { x: b.x, y },
        ],
      );
      if (kind !== "Коробка Ганна" && i % 2 === 0)
        result.push([a, { x: b.x, y }], [a, { x, y: a.y + size }]);
    }
    return result;
  }
  if (cycles.some((k) => k === kind)) {
    const step = Math.max(4, Math.abs(dx));
    if (kind === "Синусоида")
      return curve(
        (t) => ({
          x: width * t,
          y: a.y + dy * Math.sin((((width * t - a.x) / step) * Math.PI) / 2),
        }),
        Math.min(2000, Math.ceil(width / 2)),
      );
    const result: Segment[] = [];
    for (let x = (a.x % step) - step; x <= width; x += step) {
      if (kind === "Циклические линии")
        result.push([
          { x, y: 0 },
          { x, y: height },
        ]);
      else
        result.push(
          ...curve(
            (t) => ({
              x: x + t * step,
              y: a.y - Math.abs(dy) * Math.sin(Math.PI * t),
            }),
            24,
          ),
        );
    }
    return result;
  }
  if (kind === "Стрелка" || kind === "Стрелка-маркер" || kind === "Прогноз") {
    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    const wing = (n: number) => ({
      x: b.x - 12 * Math.cos(angle + n),
      y: b.y - 12 * Math.sin(angle + n),
    });
    return [
      [a, b],
      [b, wing(0.5)],
      [b, wing(-0.5)],
    ];
  }
  if (c) {
    if (kind === "Треугольник")
      return [
        [a, b],
        [b, c],
        [c, a],
      ];
    if (kind === "Регрессионный тренд" && d)
      return [
        [a, b],
        [c, d],
        [offset(a, c, a), offset(b, d, b)],
      ];
    if (
      kind === "Параллельный канал" ||
      kind === "Плоский верх/низ" ||
      kind === "Расходящийся канал"
    ) {
      const left = kind === "Плоский верх/низ" ? { x: a.x, y: c.y } : c;
      const right =
        d ??
        (kind === "Плоский верх/низ" ? { x: b.x, y: c.y } : offset(c, a, b));
      return [
        [a, b],
        [left, right],
        [mid(a, left), mid(b, right)],
      ];
    }
    if (forks.some((f) => f === kind)) {
      const origin =
        kind === "Вилы Шифа"
          ? { x: a.x, y: mid(a, b).y }
          : kind === "Видоизменённые вилы Шифа"
            ? mid(a, b)
            : a;
      const target =
        kind === "Вилы (внутрь)" ? offset(a, mid(a, b), c) : mid(b, c);
      return [
        [b, c],
        ray(origin, target),
        ray(b, offset(b, origin, target)),
        ray(c, offset(c, origin, target)),
      ];
    }
  }
  return [[a, b]];
}
export function regression(points: Pixel[]): Pixel[] {
  if (points.length < 2) return [];
  const mx = points.reduce((s, p) => s + p.x, 0) / points.length;
  const my = points.reduce((s, p) => s + p.y, 0) / points.length;
  const variance = points.reduce((s, p) => s + (p.x - mx) ** 2, 0);
  if (!variance) return [];
  const slope =
    points.reduce((s, p) => s + (p.x - mx) * (p.y - my), 0) / variance;
  const at = (x: number) => my + slope * (x - mx);
  const spread =
    2 *
    Math.sqrt(
      points.reduce((s, p) => s + (p.y - at(p.x)) ** 2, 0) / points.length,
    );
  const ends = [points[0].x, points[points.length - 1].x];
  return [0, spread].flatMap((n) => ends.map((x) => ({ x, y: at(x) + n })));
}
