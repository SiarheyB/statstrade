import {
  drawingStyle,
  frames,
  type Drawing,
  type DrawingStyle,
  type Frame,
} from "./market";

export const layerActions = [
  "На передний план",
  "На один слой вперёд",
  "На один слой назад",
  "На задний план",
] as const;
export type LayerAction = (typeof layerActions)[number];

export function reorder(
  items: Drawing[],
  item: Drawing,
  action: LayerAction,
  visible: Drawing[],
) {
  const pos = visible.indexOf(item);
  const target = [visible.length - 1, pos + 1, pos - 1, 0][
    layerActions.indexOf(action)
  ];
  if (pos < 0 || !visible[target] || target === pos) return items;
  const result = items.slice();
  result.splice(items.indexOf(item), 1);
  result.splice(items.indexOf(visible[target]), 0, item);
  return result;
}

export const frameActions = [
  "На всех интервалах",
  "Только на текущем интервале",
  "На текущем и выше",
  "На текущем и ниже",
] as const;
export function frameRange(
  action: (typeof frameActions)[number],
  frame: Frame,
) {
  const i = frames.indexOf(frame);
  switch (action) {
    case "На всех интервалах":
      return undefined;
    case "Только на текущем интервале":
      return [frame];
    case "На текущем и выше":
      return frames.slice(i);
    case "На текущем и ниже":
      return frames.slice(0, i + 1);
  }
}
export function belongsTo(d: Drawing, pane: number, layout = "") {
  return (
    (d.pane === undefined || d.pane === pane) &&
    (d.layoutName === undefined || d.layoutName === layout)
  );
}
export function onChart(
  d: Drawing,
  pane: number,
  frame: Frame,
  layout?: string,
) {
  return (
    belongsTo(d, pane, layout) &&
    !d.hidden &&
    (!d.visibleFrames || d.visibleFrames.includes(frame))
  );
}
// A template only carries presentation. Include absent keys to clear old overrides.
export function styleOf(d: DrawingStyle = {}): DrawingStyle {
  return Object.fromEntries(
    Object.keys(drawingStyle.shape).map((key) => [
      key,
      d[key as keyof DrawingStyle],
    ]),
  );
}
export function lineColor(d: Drawing) {
  return (
    d.color ??
    (d.kind === "Сигнал"
      ? "#e9ac47"
      : d.kind === "Фибоначчи"
        ? "#ad80ed"
        : d.kind === "Диапазон"
          ? "#00aa94"
          : "#528eff")
  );
}
export function alpha(color: string, opacity = 100) {
  return opacity === 100
    ? color
    : color +
        Math.round((255 * opacity) / 100)
          .toString(16)
          .padStart(2, "0");
}
export const isLevel = (d: Drawing) =>
  d.kind === "Уровень" || d.kind === "Сигнал";
export const priceTagged = (d: Drawing) =>
  isLevel(d) ||
  [
    "Горизонтальный луч",
    "Перекрещенные линии",
    "Лонг",
    "Шорт",
    "Фибоначчи",
    "Диапазон",
  ].includes(d.kind);
export const defaultWidth = (d: Drawing) =>
  d.kind === "Маркер"
    ? 15
    : d.kind === "Стрелка-маркер"
      ? 5
      : priceTagged(d)
        ? 1
        : 2;
export function cloneDrawing(d: Drawing, delta?: number) {
  if (d.fixed)
    return {
      ...d,
      locked: false,
      fixed: {
        x: d.fixed.x,
        y: d.fixed.y < 0.92 ? d.fixed.y + 0.05 : d.fixed.y - 0.05,
      },
    };
  const shift =
    delta &&
    [d.a, ...(d.b ? [d.b] : []), ...(d.extra ?? [])].every(
      (p) => p.price + delta > 0,
    )
      ? delta
      : d.a.price * 0.003;
  const offset = (p: Drawing["a"]) => ({ ...p, price: p.price + shift });
  return {
    ...d,
    locked: false,
    a: offset(d.a),
    b: d.b && offset(d.b),
    extra: d.extra?.map(offset),
  };
}
