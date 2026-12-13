import { useRef, useState, type ReactNode, type PointerEvent } from "react";
import {
  dividers,
  gridStyle,
  resizeTracks,
  type Axis,
  type Layout,
  type Sizes,
} from "./layouts";

function measure(handle: HTMLElement, axis: Axis) {
  const style = getComputedStyle(handle.parentElement!);
  const vertical = axis === "columns";
  const pixels = (vertical ? style.gridTemplateColumns : style.gridTemplateRows)
    .split(" ")
    .map(parseFloat);
  const min = parseFloat(
    style.getPropertyValue(vertical ? "--chart-width" : "--chart-height"),
  );
  return { pixels, min };
}
type Drag = ReturnType<typeof measure> & {
  id: number;
  origin: number;
  axis: Axis;
  index: number;
  layout: string;
};
export default function ChartGrid({
  layout,
  sizes = {},
  onResize,
  children,
}: {
  layout: Layout;
  sizes?: Sizes;
  onResize: (sizes: Sizes) => void;
  children: ReactNode;
}) {
  const drag = useRef<Drag | null>(null);
  const [preview, setPreview] = useState<Sizes>();
  function cancel() {
    drag.current = null;
    setPreview(undefined);
  }
  function move(e: PointerEvent<HTMLDivElement>, commit: boolean) {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    if (d.layout !== layout.id) return cancel();
    const delta = (d.axis === "columns" ? e.clientX : e.clientY) - d.origin;
    const next = delta
      ? { ...sizes, [d.axis]: resizeTracks(d.pixels, d.index, delta, d.min) }
      : undefined;
    if (!commit) return setPreview(next);
    cancel();
    if (next) onResize(next);
  }
  return (
    <div
      className="ts-plots"
      data-count={layout.count}
      style={gridStyle(layout, preview ?? sizes)}
    >
      {children}
      {(["columns", "rows"] as const).map((axis) => {
        const vertical = axis === "columns";
        return dividers(layout, axis).map(({ index, start, end }) => {
          const span = start + 1 + " / " + (end + 1);
          const track = index + " / " + (index + 1);
          const weights = sizes[axis];
          const ratio =
            weights?.length === layout[axis]
              ? weights[index - 1] / (weights[index - 1] + weights[index])
              : 0.5;
          const label =
            (vertical ? "Ширина графиков" : "Высота графиков") + " · " + index;
          return (
            <div
              key={layout.id + axis + index + "-" + start}
              role="separator"
              aria-orientation={vertical ? "vertical" : "horizontal"}
              aria-label={label}
              aria-valuenow={Math.round(100 * ratio)}
              tabIndex={0}
              title="Перетащите границу · Двойной щелчок — равные размеры"
              className="ts-divider"
              style={
                vertical
                  ? { gridColumn: track, gridRow: span }
                  : { gridRow: track, gridColumn: span }
              }
              onPointerDown={(e) => {
                if (e.button !== 0 || !e.isPrimary || drag.current) return;
                const dims = measure(e.currentTarget, axis);
                e.currentTarget.setPointerCapture(e.pointerId);
                drag.current = {
                  ...dims,
                  id: e.pointerId,
                  origin: vertical ? e.clientX : e.clientY,
                  axis,
                  index,
                  layout: layout.id,
                };
              }}
              onPointerMove={(e) => move(e, false)}
              onPointerUp={(e) => move(e, true)}
              onLostPointerCapture={cancel}
              onPointerCancel={cancel}
              onDoubleClick={() => onResize({ ...sizes, [axis]: undefined })}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.stopPropagation();
                  cancel();
                  return;
                }
                if (e.key === "Enter") {
                  onResize({ ...sizes, [axis]: undefined });
                  return;
                }
                const direction =
                  e.key === (vertical ? "ArrowRight" : "ArrowDown")
                    ? 1
                    : e.key === (vertical ? "ArrowLeft" : "ArrowUp")
                      ? -1
                      : 0;
                if (!direction) return;
                e.preventDefault();
                e.stopPropagation();
                const { pixels, min } = measure(e.currentTarget, axis);
                onResize({
                  ...sizes,
                  [axis]: resizeTracks(
                    pixels,
                    index,
                    direction * (e.shiftKey ? 40 : 10),
                    min,
                  ),
                });
              }}
            />
          );
        });
      })}
    </div>
  );
}
