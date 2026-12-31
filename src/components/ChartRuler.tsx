"use client";

import { useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref, type RefObject } from "react";
import { formatRuler, measure, pointAt, priceDigits, type Anchor, type RulerPlot } from "@/lib/chartRuler";

export type RulerHandle = { project: (plot: RulerPlot | null) => void };
type Props = {
  ref?: Ref<RulerHandle>;
  target: RefObject<Element | null>;
  locale: "ru" | "en";
  plot?: RulerPlot;
  onStart?: () => void;
};
type Range = { start: Anchor; end: Anchor; digits: number; tracking: boolean };
type Frame = Range & { plot: RulerPlot };

// The SVG is a sibling of the chart. Pointer updates only repaint this layer.
// Imperative canvases publish their current scales on draw, SVGs pass a prop.
export function ChartRuler({ ref, target, locale, plot, onStart }: Props) {
  const projection = useRef<RulerPlot | null>(null);
  const range = useRef<Range | null>(null);
  const dismiss = useRef<() => void>(null);
  const [frame, setFrame] = useState<Frame | null>(null);
  const clearHover = useEffectEvent(() => onStart?.());
  useImperativeHandle(ref, () => ({
    project(next) {
      const last = projection.current;
      projection.current = next;
      if (!range.current) return;
      if (!next?.bars.length) {
        dismiss.current?.();
        return;
      }
      // Hover repaints the base canvas even when the transform hasn't changed.
      if (last && last.bars === next.bars && last.width === next.width && last.height === next.height &&
          last.left === next.left && last.right === next.right && last.top === next.top && last.bottom === next.bottom &&
          last.min === next.min && last.max === next.max &&
          last.x(0) === next.x(0) && last.x(next.bars.length - 1) === next.x(next.bars.length - 1)) return;
      setFrame({ ...range.current, plot: next });
    },
  }), []);
  useLayoutEffect(() => { if (plot) projection.current = plot; }, [plot]);

  // The target may be a parent (the split depth chart). Its ref is attached
  // only after child layout effects have run.
  useEffect(() => {
    if (!target.current) return;
    const surface = target.current;
    let pending: PointerEvent | null = null;
    let press: { id: number; x: number; y: number; finish: boolean } | null = null;
    let consumeClick = false;

    function clear() {
      pending = null;
      press = null;
      range.current = null;
      setFrame(null);
      window.removeEventListener("keydown", escape, true);
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("blur", clear);
    }
    dismiss.current = clear;
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.stopPropagation();
        clear();
      }
    }
    function outside(e: PointerEvent) {
      if (!surface.contains(e.target as Node)) clear();
    }
    function position(e: PointerEvent, p: RulerPlot) {
      const rect = surface.getBoundingClientRect();
      return {
        x: (e.clientX - rect.left) * p.width / rect.width,
        y: (e.clientY - rect.top) * p.height / rect.height,
      };
    }
    function down(e: PointerEvent) {
      if (e.button !== 0 || press) return;
      consumeClick = false;
      pending = null;
      if (e.pointerType === "touch" || (e.target as Element).closest("button,input,select,a,label")) {
        if (range.current) clear();
        return;
      }
      if (!e.shiftKey && !range.current) {
        pending = e;
        return;
      }
      begin(e);
    }
    function begin(e: PointerEvent) {
      const p = projection.current;
      if (!p?.bars.length || p.right <= p.left || p.bottom <= p.top || p.max <= p.min) return;
      const { x, y } = position(e, p);
      if (!(x >= p.left && x <= p.right && y >= p.top && y <= p.bottom)) {
        if (range.current) clear();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      consumeClick = true;
      if (!e.shiftKey && range.current && !range.current.tracking) {
        clear();
        return;
      }
      const previous = range.current?.tracking ? range.current : null;
      const digits = previous?.digits ?? priceDigits(p.bars);
      const end = pointAt(p, x, y, digits);
      press = { id: e.pointerId, x: e.clientX, y: e.clientY, finish: !!previous };
      surface.setPointerCapture?.(e.pointerId);
      range.current = { start: previous?.start ?? end, end, digits, tracking: true };
      setFrame({ ...range.current, plot: p });
      clearHover();
      window.addEventListener("keydown", escape, true);
      window.addEventListener("pointerdown", outside, true);
      window.addEventListener("blur", clear);
    }
    function update(e: PointerEvent) {
      if (pending && e.pointerId === pending.pointerId) {
        // Also allow pressing Shift just after the mouse button, before pan starts.
        if (e.shiftKey && (e.buttons & 1)) begin(pending);
        pending = null;
      }
      const r = range.current, p = projection.current;
      if (!r?.tracking || !p || (press && press.id !== e.pointerId)) return;
      e.stopPropagation();
      const { x, y } = position(e, p);
      const end = pointAt(p, x, y, r.digits);
      if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) >= 3) press.finish = true;
      const done = e.type === "pointerup" && press?.finish;
      if (e.type === "pointerup") press = null;
      if (!done && r.end.t === end.t && r.end.price === end.price) return;
      range.current = { ...r, end, tracking: !done };
      setFrame({ ...range.current, plot: p });
    }
    function cancel(e: PointerEvent) {
      pending = null;
      if (press?.id === e.pointerId) clear();
    }
    function mouse(e: MouseEvent) {
      // The browser still emits click after a captured pointerup.
      if (e.type === "mousemove" ? range.current?.tracking : consumeClick) {
        e.preventDefault();
        e.stopPropagation();
      }
    }
    const controller = new AbortController();
    const options = { capture: true, signal: controller.signal };
    const listen = <K extends keyof GlobalEventHandlersEventMap,>(type: K, handler: (e: GlobalEventHandlersEventMap[K]) => void) =>
      surface.addEventListener(type, handler as EventListener, options);
    listen("pointerdown", down);
    listen("pointermove", update);
    listen("pointerup", update);
    listen("pointercancel", cancel);
    listen("lostpointercapture", cancel);
    for (const event of ["mousedown", "mousemove", "mouseup", "click", "dblclick"] as const) {
      listen(event, mouse);
    }
    return () => { controller.abort(); clear(); dismiss.current = null; };
  }, [target]);

  if (!frame) return null;
  const { start, end, digits, tracking } = frame;
  const p = plot ?? frame.plot;
  if (!p.bars.length || p.width <= 0 || p.height <= 0 || p.bottom <= p.top || p.right <= p.left) return null;
  const result = measure(p, start, end, digits);
  const [change, bars] = formatRuler(result, locale);
  const { x0, x1, y0, y1 } = result;
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const w = Math.abs(x0 - x1), h = Math.abs(y0 - y1);
  const dx = Math.sign(x1 - x0) * Math.min(5, w / 2);
  const dy = Math.sign(y1 - y0) * Math.min(5, h / 2);
  const color = result.ticks < 0 ? "#f23645" : "#2962ff";
  const width = p.right - p.left, height = p.bottom - p.top;
  const center = (cx - p.left) / width * 100;
  const high = Math.min(y0, y1), low = Math.max(y0, y1);
  if (low < p.top || high > p.bottom || Math.max(x0, x1) < p.left || Math.min(x0, x1) > p.right) return null;
  const below = (y1 > y0 && p.bottom - low >= 62) || (y1 <= y0 && high - p.top < 62);
  const edge = ((below ? low : high) - p.top) / height * 100;
  return (
    <div className="absolute pointer-events-none overflow-hidden select-none z-10" style={{
      containerType: "inline-size",
      left: p.left / p.width * 100 + "%", width: width / p.width * 100 + "%",
      top: p.top / p.height * 100 + "%", height: height / p.height * 100 + "%",
    }}>
      <svg className="absolute inset-0 w-full h-full" viewBox={`${p.left} ${p.top} ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true">
        <rect x={Math.min(x0,x1)} y={high} width={w} height={h} fill={color} fillOpacity={0.19}/>
        {tracking && <path d={`M${p.left} ${y1}H${p.right} M${x1} ${p.top}V${p.bottom}`}
          stroke="var(--color-muted)" strokeDasharray="4 4" fill="none" />}
        <g stroke={color} fill="none">
          {!!dx && <path d={`M${x0} ${cy}H${x1} m${-dx} -5 l${dx} 5 l${-dx} 5`} vectorEffect="non-scaling-stroke" />}
          {!!dy && <path d={`M${cx} ${y0}V${y1} m-5 ${-dy} l5 ${dy} l5 ${-dy}`} vectorEffect="non-scaling-stroke" />}
        </g>
      </svg>
      <div className="absolute rounded text-center text-white font-sans whitespace-nowrap"
        style={{
          backgroundColor: color, fontSize: 13, fontVariantNumeric: "tabular-nums", lineHeight: "20px", padding: "5px 10px",
          left: center + "%", top: `clamp(3px, calc(${edge}% + ${below ? 10 : -60}px), calc(100% - 53px))`,
          // cqw is relative to the price pane. Percent inside translateX is relative to the label.
          transform: `translateX(clamp(calc(${-center}cqw + 3px), -50%, calc(${100 - center}cqw - 100% - 3px)))`,
        }}>
        <div>{change}</div>
        <div>{bars}</div>
      </div>
    </div>
  );
}
