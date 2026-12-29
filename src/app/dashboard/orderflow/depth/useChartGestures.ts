"use client";
import {
  useEffect,
  useEffectEvent,
  useRef,
  type PointerEvent as Pointer,
  type MouseEvent as Mouse,
} from "react";
import type { chartModel } from "./renderDepth";
import {
  initial,
  scaleTime,
  translateTime,
  scalePrice,
  translatePrice,
  type TimeView,
  type PriceRange,
} from "./viewport";

type Model = ReturnType<typeof chartModel>;
type Point = { x: number; y: number };
type Axis = "time" | "price" | "plot" | "strip";
type Drag = {
  axis: Axis;
  origin: Point;
  time: TimeView;
  price: PriceRange;
  perPixel: number;
  distance: number;
  moved: boolean;
  vertical?: boolean;
};
export type Navigation = {
  time: TimeView;
  navigate: (fn: (v: TimeView) => TimeView) => void;
  price?: PriceRange;
  setPrice: (fn: (v: PriceRange | undefined) => PriceRange | undefined) => void;
  reset: () => void;
};
const control = (target: EventTarget | null) =>
  target instanceof Element && target.closest("button,label,input");
function point(el: HTMLElement, e: { clientX: number; clientY: number }) {
  const r = el.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}
function axis(g: Model["g"], p: Point): Axis {
  if (p.y >= g.bottom) return "time";
  if (p.y >= g.price) return "strip";
  return p.x >= g.right ? "price" : "plot";
}
function focus(g: Model["g"], x: number) {
  return Math.max(0, Math.min(1, (x - g.left) / Math.max(1, g.right - g.left)));
}
function gesture(points: Map<number, Point>) {
  const [a, b] = Array.from(points.values());
  return !b
    ? { origin: a, distance: 0 }
    : {
        origin: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      };
}
const factor = (delta: number) => Math.exp(Math.max(-4, Math.min(4, delta)));

export function useChartGestures(
  model: Model,
  { time, navigate, setPrice, reset }: Navigation,
  move: (p: Point | null) => void,
) {
  const plot = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, Point>());
  const drag = useRef<Drag | null>(null);
  const { g, min, max, hasPrices } = model;
  const wheel = useEffectEvent((e: WheelEvent) => {
    if (!plot.current || control(e.target)) return;
    const p = point(plot.current, e);
    const area = axis(g, p);
    // Lower indicator panes still allow the page to scroll on stacked layouts.
    if (area === "strip" && !e.ctrlKey && !e.shiftKey && Math.abs(e.deltaY) > Math.abs(e.deltaX)) return;
    e.preventDefault();
    if (drag.current) return;
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? g.h : 1;
    const delta = e.deltaY * unit;
    const k = factor(delta * (e.ctrlKey ? 0.012 : 0.002));
    if (area === "price") {
      if (!hasPrices) return;
      const ratio = (max - model.priceAt(p.y)) / (max - min);
      setPrice((v) => {
        const range = v ?? { min, max };
        return scalePrice(range, k, range.max - ratio * (range.max - range.min));
      });
    } else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      const pixels = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX * unit : delta;
      navigate((v) => translateTime(v, (pixels * v.span) / Math.max(1, g.right - g.left)));
    } else if (delta) navigate((v) => scaleTime(v, k, focus(g, p.x)));
  });
  useEffect(() => {
    const el = plot.current;
    const handle = (e: WheelEvent) => wheel(e);
    el?.addEventListener("wheel", handle, { passive: false });
    return () => el?.removeEventListener("wheel", handle);
  }, []);
  function begin() {
    const { origin, distance } = gesture(pointers.current);
    drag.current = {
      origin,
      distance,
      time,
      price: { min, max },
      perPixel: model.priceAt(0) - model.priceAt(1),
      axis: axis(g, origin),
      moved: !!distance,
    };
  }
  function down(e: Pointer<HTMLDivElement>) {
    if (e.button !== 0 || control(e.target) || pointers.current.size >= 2) return;
    pointers.current.set(e.pointerId, point(e.currentTarget, e));
    e.currentTarget.setPointerCapture?.(e.pointerId);
    begin();
    move(null);
  }
  function motion(e: Pointer<HTMLDivElement>) {
    const p = point(e.currentTarget, e);
    const d = drag.current;
    if (!d) {
      if (e.pointerType !== "touch") move(control(e.target) ? null : p);
      return;
    }
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, p);
    const { origin, distance } = gesture(pointers.current);
    const dx = origin.x - d.origin.x,
      dy = origin.y - d.origin.y;
    if (!d.moved && Math.hypot(dx, dy) < 3) return;
    d.moved = true;
    const width = Math.max(1, g.right - g.left);
    if (distance && d.distance) {
      const scaled = scaleTime(d.time, d.distance / distance, focus(g, d.origin.x));
      navigate(() => translateTime(scaled, (-dx * scaled.span) / width));
    } else if (d.axis === "price") {
      if (hasPrices) setPrice(() => scalePrice(d.price, factor(dy * 0.008), (d.price.min + d.price.max) / 2));
    } else if (d.axis === "time") {
      navigate(() => scaleTime(d.time, factor(dx * 0.006), 1));
    } else {
      navigate(() => translateTime(d.time, (-dx * d.time.span) / width));
      if (d.axis === "plot" && hasPrices && (Math.abs(dy) > 4 || d.vertical)) {
        d.vertical = true;
        setPrice(() => translatePrice(d.price, dy * d.perPixel));
      }
    }
  }
  function end(e: Pointer<HTMLDivElement>) {
    if (!pointers.current.delete(e.pointerId)) return;
    if (pointers.current.size) {
      begin();
      if (drag.current) drag.current.moved = true;
    } else {
      const tap = !drag.current?.moved;
      drag.current = null;
      if (tap && e.type === "pointerup") move(point(e.currentTarget, e));
    }
  }
  function doubleClick(e: Mouse<HTMLDivElement>) {
    if (control(e.target)) return;
    const area = axis(g, point(e.currentTarget, e));
    if (area === "price") setPrice(() => undefined);
    else if (area === "time") navigate(() => initial);
    else reset();
  }
  return {
    ref: plot,
    onPointerDown: down,
    onPointerMove: motion,
    onPointerUp: end,
    onPointerCancel: end,
    onLostPointerCapture: end,
    onPointerLeave: () => move(null),
    onDoubleClick: doubleClick,
  };
}
