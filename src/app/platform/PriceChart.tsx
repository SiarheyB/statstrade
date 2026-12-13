"use client";
import {
  useImperativeHandle,
  type Ref,
  useEffect,
  useRef,
  useEffectEvent,
  useState,
} from "react";
import {
  createChart,
  CrosshairMode,
  CandlestickSeries,
  AreaSeries,
  BarSeries,
  BaselineSeries,
  LineType,
  type IPrimitivePaneRenderer,
  HistogramSeries,
  LineSeries,
  ColorType,
  type IChartApi,
  type LogicalRange,
  type ISeriesApi,
  type Time,
} from "lightweight-charts";
import {
  fmt,
  defaultAppearance,
  displayPrice,
  type Appearance,
  position,
  studies,
  type Bar,
  retracements,
  heikinAshi,
  type ChartStyle,
  type Scale,
  scales,
  type Drawing,
  type Study,
  type SyncSettings,
} from "./market";
import {
  PriceActions,
  type QuickAction,
  type PriceTarget,
} from "./PriceActions";
import { brushes, isDrawing, type Tool } from "./drawingTools";
import { type Part, candleAt, layer, move, snap } from "./drawingLayer";
import { alpha, lineColor, priceTagged } from "./drawingOptions";
import { Camera } from "lucide-react";
import { calculate } from "./studies";

const colors = [
  "",
  "#e9ac47",
  "#5596ff",
  "#ab79eb",
  "#00a4cc",
  "#7488dd",
  "#ad80ed",
  "#568eff",
  "#db9840",
  "#10a78e",
];
const separate = new Set(["RSI 14", "MACD", "ATR 14", "Stoch"]);
type Props = {
  appearance?: Appearance;
  style?: ChartStyle;
  scale?: Scale;
  inverted?: boolean;
  title: string;
  cursor: EventTarget;
  sync?: SyncSettings;
  active?: boolean;
  instrument?: string;
  bars: Bar[];
  light: boolean;
  indicators: Study[];
  marks: Drawing[];
  selected?: Drawing;
  draft?: Drawing;
  magnet?: boolean;
  editing?: boolean;
  edit?: (item?: Drawing, next?: Drawing, clone?: boolean) => void;
  cloneOffset?: Ref<(price: number) => number | undefined>;
  configureDrawing?: (item: Drawing) => void;
  risk: number;
  pick: (p: Drawing["a"], fixed?: Drawing["fixed"]) => void;
  tool?: Tool;
  quick?: QuickAction;
  weakMagnet?: boolean;
  snapStudies?: boolean;
  onStroke?: (points: Drawing["a"][]) => void;
  reset: number;
};
type Plot = {
  chart: IChartApi;
  price: ISeriesApi<
    "Candlestick" | "Bar" | "Line" | "Area" | "Baseline" | "Histogram"
  >;
  update: (bars: Bar[]) => void;
  snap: (point: Drawing["a"], y: number, studies: boolean) => Drawing["a"];
};
function setup(
  node: HTMLDivElement,
  light: boolean,
  indicators: Study[],
  style: ChartStyle,
  scale: Scale,
  inverted: boolean,
  appearance: Appearance,
): Plot {
  const { up, down, line: lineColor, offset } = appearance;
  const local = (time: Time) => new Date((Number(time) + offset * 3600) * 1000);
  const localTime = new Intl.DateTimeFormat("ru-RU", {
    timeZone: "UTC",
    day: "2-digit",
    month: "short",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
  const clock = new Intl.DateTimeFormat("ru-RU", {
    timeZone: "UTC",
    hour: "2-digit",
    minute: "2-digit",
  });
  const grid = { color: light ? "#edf0f6" : "#1c2636" };
  const chart = createChart(node, {
    autoSize: true,
    layout: {
      background: { type: ColorType.Solid, color: light ? "#fff" : "#101722" },
      textColor: light ? "#52647a" : "#8c9cb5",
      fontSize: 11,
    },
    grid: {
      vertLines: { ...grid, visible: appearance.vertical },
      horzLines: { ...grid, visible: appearance.horizontal },
    },
    ...(offset
      ? {
          localization: {
            timeFormatter: (time: Time) => localTime.format(local(time)),
          },
        }
      : {}),
    timeScale: {
      ...(offset
        ? {
            tickMarkFormatter: (time: Time, kind: number) => {
              const date = local(time);
              if (kind >= 3) return clock.format(date);
              if (kind === 0) return String(date.getUTCFullYear());
              if (kind === 1)
                return date.toLocaleString("ru-RU", {
                  month: "short",
                  timeZone: "UTC",
                });
              return String(date.getUTCDate());
            },
          }
        : {}),
      timeVisible: true,
      secondsVisible: false,
      rightOffset: 6,
      borderVisible: false,
    },
    rightPriceScale: {
      borderVisible: false,
      mode: scales.indexOf(scale),
      invertScale: inverted,
    },
    crosshair: {
      mode: CrosshairMode.Normal,
      vertLine: { visible: false, labelBackgroundColor: "#435475" },
      horzLine: { labelBackgroundColor: "#435475" },
    },
  });
  const line =
    style === "Линия" ||
    style === "Линия с точками" ||
    style === "Ступенчатая линия";
  const custom =
    style === "Мин-Макс" || style === "Свечи объёма" || style === "Область HLC";
  function createPrice(): Plot["price"] {
    if (line)
      return chart.addSeries(LineSeries, {
        crosshairMarkerVisible: false,
        color: lineColor,
        lineWidth: 2,
        lineType:
          style === "Ступенчатая линия" ? LineType.WithSteps : LineType.Simple,
        pointMarkersVisible: style === "Линия с точками",
        pointMarkersRadius: 3,
      });
    if (style === "Область")
      return chart.addSeries(AreaSeries, {
        crosshairMarkerVisible: false,
        lineColor: lineColor,
        topColor: lineColor + "66",
        bottomColor: lineColor + "05",
        lineWidth: 2,
      });
    if (style === "Базовая линия")
      return chart.addSeries(BaselineSeries, {
        crosshairMarkerVisible: false,
        topLineColor: up,
        bottomLineColor: down,
      });
    if (style === "Столбцы") return chart.addSeries(HistogramSeries);
    if (style === "Бары")
      return chart.addSeries(BarSeries, {
        upColor: up,
        downColor: down,
        openVisible: !appearance.hideOpen,
        thinBars: appearance.thin,
      });
    return chart.addSeries(CandlestickSeries, {
      upColor: custom || style === "Полые свечи" ? "transparent" : up,
      downColor: custom ? "transparent" : down,
      borderVisible: style === "Полые свечи" || (!custom && appearance.borders),
      borderUpColor: up,
      borderDownColor: down,
      wickVisible:
        appearance.wicks && style !== "Область HLC" && style !== "Мин-Макс",
      wickUpColor: up,
      wickDownColor: down,
      ...(custom ? { priceLineColor: lineColor, lastValueVisible: true } : {}),
    });
  }
  const price = createPrice();
  let previous: Bar[] = [];
  // Native OHLC data keeps the scale, cursor and drawings in price coordinates.
  if (custom) {
    const renderer: IPrimitivePaneRenderer = {
      draw(target) {
        const scale = chart.timeScale();
        const range = scale.getVisibleLogicalRange();
        if (!range || range.to < 0) return;
        const visible = previous.slice(
          Math.max(0, Math.floor(range.from) - 1),
          Math.ceil(range.to) + 2,
        );
        if (!visible.length) return;
        target.useMediaCoordinateSpace(({ context: ctx }) => {
          ctx.save();
          if (style !== "Область HLC") {
            const minMax = style === "Мин-Макс";
            const max = visible.reduce((m, b) => Math.max(m, b.volume), 0) || 1;
            const spacing = scale.options().barSpacing;
            for (const bar of visible) {
              const x = scale.timeToCoordinate(bar.time),
                a = price.priceToCoordinate(minMax ? bar.high : bar.open),
                b = price.priceToCoordinate(minMax ? bar.low : bar.close);
              if (x == null || a == null || b == null) continue;
              const width = Math.max(
                1,
                spacing * (minMax ? 0.72 : 0.12 + (0.78 * bar.volume) / max),
              );
              ctx.fillStyle = bar.close >= bar.open ? up : down;
              ctx.fillRect(
                x - width / 2,
                Math.min(a, b),
                width,
                Math.max(1, Math.abs(a - b)),
              );
            }
          } else {
            const points = visible.map((bar) => ({
              x: scale.timeToCoordinate(bar.time)!,
              high: price.priceToCoordinate(bar.high)!,
              low: price.priceToCoordinate(bar.low)!,
              close: price.priceToCoordinate(bar.close)!,
            }));
            for (const edge of ["high", "low"] as const) {
              const color = edge === "high" ? up : down;
              ctx.beginPath();
              for (const p of points) ctx.lineTo(p.x, p[edge]);
              ctx.strokeStyle = color;
              ctx.stroke();
              for (let i = points.length - 1; i >= 0; i--)
                ctx.lineTo(points[i].x, points[i].close);
              ctx.fillStyle = color + "44";
              ctx.fill();
            }
            ctx.beginPath();
            for (const p of points) ctx.lineTo(p.x, p.close);
            ctx.strokeStyle = lineColor;
            ctx.lineWidth = 2;
            ctx.stroke();
          }
          ctx.restore();
        });
      },
    };
    const views = [{ renderer: () => renderer }];
    price.attachPrimitive({ paneViews: () => views });
  }
  let rendered: Bar[] = [];
  // Reuse plotted values instead of recomputing indicators on every pointer move.
  const overlays: number[][] = [];
  let pane = 0;
  const updates = indicators.map((study) => {
    if (study === "Объём") {
      const vol = chart.addSeries(HistogramSeries, {
        priceScaleId: "volume",
        priceFormat: { type: "volume" },
        priceLineVisible: false,
        lastValueVisible: false,
      });
      vol.priceScale().applyOptions({ scaleMargins: { top: 0.83, bottom: 0 } });
      return (bars: Bar[], full: boolean) => {
        const data = (full ? bars : bars.slice(-1)).map((b) => ({
          time: b.time,
          value: b.volume,
          color: b.close >= b.open ? up + "55" : down + "55",
        }));
        if (full) vol.setData(data);
        else vol.update(data[0]);
      };
    }
    const index = separate.has(study) ? ++pane : 0;
    const lines = Array.from(
      { length: study === "Bollinger" ? 3 : study === "MACD" ? 2 : 1 },
      (_, i) =>
        chart.addSeries(
          LineSeries,
          {
            color:
              i === 1 && study === "MACD"
                ? "#eda450"
                : colors[studies.indexOf(study)],
            lineWidth: 1,
            priceLineVisible: false,
            lastValueVisible: index !== 0,
            title: index && !i ? study : "",
            crosshairMarkerVisible: false,
          },
          index,
        ),
    );
    return (bars: Bar[], full: boolean) => {
      calculate(study, bars).forEach((values, j) => {
        if (index === 0) overlays.push(values);
        if (full)
          lines[j].setData(
            values.flatMap((value, i) =>
              Number.isFinite(value) ? [{ time: bars[i].time, value }] : [],
            ),
          );
        else if (Number.isFinite(values.at(-1)))
          lines[j].update({ time: bars.at(-1)!.time, value: values.at(-1)! });
      });
    };
  });
  if (pane) chart.panes()[0].setStretchFactor(4);

  return {
    chart,
    price,
    snap(point, y, studies) {
      // Compare on screen, including when the price scale is logarithmic.
      return snap(
        point,
        rendered,
        (value) => Math.abs((price.priceToCoordinate(value) ?? Infinity) - y),
        studies ? overlays : undefined,
      );
    },
    update(bars) {
      const first = !previous.length;
      const full =
        first || previous[0] !== bars[0] || previous.length !== bars.length;
      if (first) {
        const decimals =
          appearance.precision >= 0
            ? appearance.precision
            : Math.max(
                2,
                Math.min(10, 4 - Math.floor(Math.log10(bars.at(-1)!.close))),
              );
        price.applyOptions({
          priceLineVisible: appearance.priceLine,
          lastValueVisible: appearance.lastPrice,
          priceFormat: {
            type: "price",
            precision: decimals,
            minMove: 10 ** -decimals,
          },
        });
      }
      const data = style === "Хейкен Аши" ? heikinAshi(bars) : bars;
      if (first && style === "Базовая линия")
        price.applyOptions({
          baseValue: { type: "price", price: bars[0].close },
        });
      if (
        line ||
        style === "Область" ||
        style === "Базовая линия" ||
        style === "Столбцы"
      ) {
        const point = (b: Bar) => ({
          time: b.time,
          value: b.close,
          ...(style === "Столбцы"
            ? { color: b.close >= b.open ? up : down }
            : {}),
        });
        if (full) price.setData(data.map(point));
        else price.update(point(data.at(-1)!));
      } else if (style === "Бары" && appearance.previousClose) {
        const colored = (b: Bar, i: number) => ({
          ...b,
          color: b.close >= (data[i - 1]?.close ?? b.open) ? up : down,
        });
        if (full) price.setData(data.map(colored));
        else price.update(colored(data.at(-1)!, data.length - 1));
      } else if (full) price.setData(data);
      else price.update(data.at(-1)!);
      rendered = data;
      overlays.length = 0;
      updates.forEach((fn) => fn(bars, full));
      if (first)
        chart.timeScale().setVisibleLogicalRange({
          from: Math.max(-1, bars.length - 110),
          to: bars.length + 6,
        });
      previous = bars;
    },
  };
}
export default function PriceChart({
  title,
  appearance = defaultAppearance,
  style = "Свечи",
  scale = "Обычная",
  inverted = false,
  cursor,
  sync,
  active,
  instrument,
  bars,
  light,
  indicators,
  marks,
  selected,
  draft,
  magnet,
  tool = "Курсор",
  quick,
  weakMagnet,
  snapStudies,
  onStroke,
  editing,
  edit,
  configureDrawing,
  cloneOffset,
  risk,
  pick,
  reset,
}: Props) {
  const { up, down } = appearance;
  const node = useRef<HTMLDivElement>(null),
    plot = useRef<Plot | null>(null);
  useImperativeHandle(
    cloneOffset,
    () => (value) => {
      const p = plot.current;
      const y = p?.price.priceToCoordinate(value);
      if (!p || y == null) return;
      const shifted = p.price.coordinateToPrice(y < 30 ? y + 20 : y - 20);
      if (shifted != null) return shifted - value;
    },
    [],
  );
  const viewport = useRef<LogicalRange | null>(null);
  const [hover, setHover] = useState<Time>();
  const overlay = useRef<ReturnType<typeof layer> | null>(null);
  const latest = useRef(bars);
  useEffect(() => {
    latest.current = bars;
  }, [bars]);
  useEffect(() => {
    if (!draft) overlay.current?.preview();
  }, [draft]);
  const crosshair = sync?.crosshair ?? true;
  const select = useEffectEvent(pick);
  const links = useEffectEvent(() => ({
    crosshair,
    instrument,
    time: sync?.time,
  }));
  const target = useRef<PriceTarget | null>(null);
  const refreshPointer = useRef<(() => void) | null>(null);
  const events = useEffectEvent(() => ({
    magnet,
    editing,
    edit,
    configureDrawing,
    draft,
    tool,
    weakMagnet,
    snapStudies,
    onStroke,
  }));
  useEffect(() => {
    const arrow = tool === "Указатель";
    plot.current?.chart.applyOptions?.({
      crosshair: {
        horzLine: { visible: !arrow, labelVisible: !arrow },
        vertLine: { labelVisible: !arrow },
      },
    });
  }, [tool, light, indicators, cursor, style, scale, inverted, appearance]);
  function download() {
    const a = document.createElement("a");
    a.download = title + ".png";
    a.href = plot.current!.chart.takeScreenshot().toDataURL();
    a.click();
  }
  useEffect(() => {
    const p = setup(
      node.current!,
      light,
      indicators,
      style,
      scale,
      inverted,
      appearance,
    );
    plot.current = p;
    // The chart combines rapid taps into a double-click and drops the second
    // point of a drawing even when the two taps are on different candles.
    let origin: PointerEvent | undefined;
    let drag:
      | { item: Drawing; part: Part; clone: boolean; from: Drawing["a"] }
      | undefined;
    type Location = { x: number; y: number; point: Drawing["a"] };
    function coordinates(
      e: MouseEvent,
      forPrice = false,
    ): Location | undefined {
      const rect = element.getBoundingClientRect();
      const x = e.clientX - rect.left,
        y = e.clientY - rect.top;
      const pane = p.chart.paneSize(0);
      if (x < 0 || y < 0 || y >= pane.height) return;
      // The right axis has a price but no candle. Keep drawings inside the plot.
      const onAxis = x >= pane.width;
      if (onAxis && (!forPrice || x >= rect.width)) return;
      const time =
        (onAxis ? null : p.chart.timeScale().coordinateToTime(x)) ??
        (forPrice ? latest.current.at(-1)?.time : undefined);
      const price = p.price.coordinateToPrice(y);
      if (typeof time === "number" && price && price > 0)
        return { x, y, point: { time, price } };
    }
    let stroke: Drawing["a"][] | undefined;
    let lastPointer: PointerEvent | undefined;
    let invertedMagnet = false;
    let attracted: Location | undefined;
    function resolve(at: Location, invert: boolean): Location {
      const { tool, magnet, weakMagnet, snapStudies } = events();
      if (drag?.clone || Boolean(magnet) === invert) return at;
      if (
        drag
          ? drag.item.locked || drag.item.fixed || tool === "Ластик"
          : !isDrawing(tool) || tool === "Закреплённый текст"
      )
        return at;
      const point = p.snap(at.point, at.y, !!snapStudies);
      if (point === at.point) return at;
      const y = p.price.priceToCoordinate(point.price);
      const x = p.chart.timeScale().timeToCoordinate(point.time as Time);
      if (x == null || y == null || (weakMagnet && Math.abs(y - at.y) > 12))
        return at;
      return { x, y, point };
    }
    function positionCrosshair(at: Location) {
      p.chart.setCrosshairPosition(
        at.point.price,
        at.point.time as Time,
        p.price,
      );
      send(at.point.time as Time, at.x, at.point.price);
    }
    function configure(e: MouseEvent) {
      if (!events().editing || events().tool === "Ластик") return;
      const at = coordinates(e, true);
      const hit =
        at && at.x < p.chart.paneSize(0).width && overlay.current?.find(at);
      if (hit) {
        e.preventDefault();
        e.stopPropagation();
        events().configureDrawing?.(hit.item);
      }
    }
    function press(e: PointerEvent) {
      cancel();
      if (e.button !== 0 || !e.isPrimary) return;
      origin = e;
      const at = coordinates(e, !!events().editing);
      if (!at || at.x >= p.chart.paneSize(0).width) return;
      if (
        brushes.some((t) => t === events().tool) ||
        events().tool === "Увеличение"
      ) {
        stroke = [resolve(at, e.ctrlKey || e.metaKey).point];
        e.preventDefault();
        e.stopPropagation();
        element.setPointerCapture?.(e.pointerId);
        return;
      }
      if (!events().editing) return;
      const hit = overlay.current?.find(at);
      if (!hit) return;
      const clone =
        (e.ctrlKey || e.metaKey) &&
        events().tool !== "Ластик" &&
        !hit.item.locked;
      drag = { ...hit, clone, part: clone ? "body" : hit.part, from: at.point };
      e.preventDefault();
      e.stopPropagation();
      element.setPointerCapture?.(e.pointerId);
    }
    function cancel() {
      if (drag || stroke) overlay.current?.preview();
      stroke = undefined;
      drag = undefined;
      origin = undefined;
      element.style.cursor = "";
    }
    function pointer(e: PointerEvent, at: Location | undefined) {
      if (!drag || !origin || origin.pointerId !== e.pointerId) return;
      if (!at) return;
      const { item, part, from } = drag;
      const to = at.point;
      if (item.fixed) {
        const { width, height } = p.chart.paneSize(0);
        return item.locked
          ? item
          : { ...item, fixed: { x: at.x / width, y: at.y / height } };
      }
      if (item.kind === "Уровень" || item.kind === "Сигнал")
        return move(item, "a", from, to);
      return move(item, part, from, to);
    }
    function clearTarget() {
      if (actions?.dataset.open === "true") return;
      target.current = null;
      host.style.removeProperty("--plus-x");
      host.style.removeProperty("--plus-y");
      host.style.removeProperty("--plus-label");
      host.removeAttribute("data-price-axis");
    }
    function motion(
      e: PointerEvent,
      invert = e.ctrlKey || e.metaKey,
      resized = false,
    ) {
      const onChart = element.contains(e.target as Node);
      const onPlus = actions?.contains(e.target as Node);
      const raw = onChart ? coordinates(e) : undefined;
      lastPointer = raw ? e : undefined;
      invertedMagnet = invert;
      const at = raw && resolve(raw, invert);
      const wasAttracted = !!attracted;
      attracted = at !== raw ? at : undefined;
      element.toggleAttribute("data-snapped", !!attracted);
      if (at && (attracted || wasAttracted || resized)) positionCrosshair(at);
      const quote =
        at ?? (onChart || onPlus ? coordinates(e, true) : undefined);
      if (!quote) clearTarget();
      else if (actions?.dataset.open !== "true") {
        const { width } = p.chart.paneSize(0);
        const precision =
          appearance.precision >= 0
            ? appearance.precision
            : Math.max(
                2,
                Math.min(
                  10,
                  4 - Math.floor(Math.log10(latest.current.at(-1)!.close)),
                ),
              );
        const rounded = Number(quote.point.price.toFixed(precision));
        target.current = {
          x: width,
          y: quote.y,
          precision: rounded ? precision : 10,
          time: quote.point.time,
          price: rounded || quote.point.price,
        };
        host.style.setProperty(
          "--plus-label",
          JSON.stringify(
            displayPrice(target.current.price, target.current.precision),
          ),
        );
        host.toggleAttribute("data-price-axis", quote.x >= width);
        host.style.setProperty("--plus-x", width + "px");
        host.style.setProperty("--plus-y", quote.y + "px");
        host.style.setProperty("--pointer-x", quote.x + "px");
        host.style.setProperty("--pointer-y", quote.y + "px");
      }
      if (!onChart) return;
      const { draft, tool } = events();
      if (stroke && at) {
        if (tool === "Увеличение")
          overlay.current?.preview(undefined, {
            kind: "Прямоугольник",
            a: stroke[0],
            b: at.point,
          });
        else if (tool === "Кисть" || tool === "Маркер") {
          if (stroke.length < 2048) stroke.push(at.point);
          overlay.current?.preview(undefined, {
            kind: tool,
            a: stroke[0],
            b: stroke[1],
            extra: stroke.slice(2),
          });
        }
        return;
      }
      if (!drag) {
        if (!draft) return;
        const next = at?.point;
        overlay.current?.preview(
          undefined,
          next
            ? {
                ...draft,
                b: draft.b ?? next,
                extra: draft.b ? [...(draft.extra ?? []), next] : [],
              }
            : undefined,
        );
        return;
      }
      const next = pointer(e, at);
      if (next) {
        element.style.cursor = drag.item.locked ? "not-allowed" : "grabbing";
        overlay.current?.preview(drag.clone ? undefined : drag.item, next);
      }
    }
    function release(e: PointerEvent) {
      if (!origin || origin.pointerId !== e.pointerId) return;
      const moved =
        Math.hypot(origin.clientX - e.clientX, origin.clientY - e.clientY) > 4;
      if (stroke) {
        const pts = stroke;
        const at = coordinates(e);
        const x = origin.clientX - element.getBoundingClientRect().left;
        cancel();
        if (events().tool === "Увеличение") {
          const scale = p.chart.timeScale();
          const start = scale.coordinateToLogical(x),
            end = at && scale.coordinateToLogical(at.x);
          if (start != null && end != null) {
            const length = scale.getVisibleLogicalRange();
            const half = length ? (length.to - length.from) / 4 : 20;
            scale.setVisibleLogicalRange(
              Math.abs(start - end) < 2
                ? { from: start - half, to: start + half }
                : { from: Math.min(start, end), to: Math.max(start, end) },
            );
          }
          select(pts[0]);
        } else if (pts.length > 1) events().onStroke?.(pts);
        return;
      }
      if (drag) {
        const { item, clone } = drag;
        const raw = coordinates(e);
        const next =
          moved && raw
            ? pointer(e, resolve(raw, e.ctrlKey || e.metaKey))
            : undefined;
        cancel();
        if (attracted) motion(e);
        if (clone && next) events().edit?.(item, next, true);
        else events().edit?.(item, next);
        return;
      }
      cancel();
      if (moved) return;
      const at = coordinates(e);
      if (!at) return;
      if (links().time && events().editing)
        cursor.dispatchEvent(
          new CustomEvent("focus-time", {
            detail: { sender: p, time: at.point.time },
          }),
        );
      if (events().editing) events().edit?.();
      else if (events().tool === "Закреплённый текст") {
        const { width, height } = p.chart.paneSize(0);
        select(at.point, { x: at.x / width, y: at.y / height });
      } else select(resolve(at, e.ctrlKey || e.metaKey).point);
    }
    // Normal mode frees the price, but the built-in vertical still rounds X
    // to the nearest bar. Use the actual pointer X and keep native axis labels.
    function vertical(x?: number | null) {
      if (x == null || x < 0 || x >= p.chart.paneSize(0).width) {
        element.style.removeProperty("--cursor-x");
        return;
      }
      element.style.setProperty("--cursor-x", x + "px");
      element.style.setProperty(
        "--time-height",
        p.chart.timeScale().height() + "px",
      );
    }
    function receive(event: Event) {
      const { sender, time, price, market } = (event as CustomEvent).detail;
      if (sender === p || !links().crosshair) return;
      const bar =
        typeof time === "number" ? candleAt(latest.current, time) : undefined;
      setHover(bar?.time);
      if (!bar || price == null || links().instrument !== market)
        p.chart.clearCrosshairPosition();
      else p.chart.setCrosshairPosition(price, bar.time, p.price);
      vertical(bar && p.chart.timeScale().timeToCoordinate(bar.time));
    }
    function send(time?: Time, x?: number, price?: number | null) {
      vertical(x);
      setHover(time);
      if (links().crosshair)
        cursor.dispatchEvent(
          new CustomEvent("move", {
            detail: { sender: p, time, price, market: links().instrument },
          }),
        );
    }
    function modifier(e: KeyboardEvent) {
      if (!lastPointer || e.repeat || (e.key !== "Control" && e.key !== "Meta"))
        return;
      motion(lastPointer, e.ctrlKey || e.metaKey);
    }
    refreshPointer.current = () => {
      if (
        lastPointer &&
        !stroke &&
        (attracted || drag || isDrawing(events().tool))
      )
        motion(lastPointer, invertedMagnet);
    };
    const clear = () => {
      lastPointer = undefined;
      attracted = undefined;
      element.removeAttribute("data-snapped");
      if (!drag) overlay.current?.preview();
      send();
    };
    const element = node.current!;
    const host = element.parentElement!;
    const actions = host.querySelector<HTMLElement>(".ts-price-actions");
    // The drawing/edit toolbar changes the plot bounds under a stationary mouse.
    // Register after the chart's own autoSize observer has updated the scale.
    const resize =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            if (lastPointer && !stroke)
              motion(lastPointer, invertedMagnet, true);
          })
        : undefined;
    resize?.observe(element);
    window.addEventListener("keydown", modifier);
    window.addEventListener("keyup", modifier);
    // The plus is a sibling of the chart canvas and receives pointer events itself.
    host.addEventListener("pointermove", motion, true);
    host.addEventListener("pointerleave", clearTarget);
    element.addEventListener("dblclick", configure, true);
    element.addEventListener("pointerdown", press, true);
    element.addEventListener("pointercancel", cancel, true);
    element.addEventListener("pointerup", release, true);
    element.addEventListener("pointerleave", clear);
    cursor.addEventListener("move", receive);
    p.chart.subscribeCrosshairMove((e) => {
      if (!e.point) {
        vertical();
        return;
      }
      if (!e.sourceEvent) return;
      // The canvas handles mousemove after pointermove. Restore our exact OHLC
      // target without broadcasting a second (unsnapped) crosshair event.
      if (attracted && e.paneIndex === 0) {
        p.chart.setCrosshairPosition(
          attracted.point.price,
          attracted.point.time as Time,
          p.price,
        );
        return;
      }
      const price =
        e.paneIndex === 0 ? p.price.coordinateToPrice(e.point.y) : null;
      send(e.time, e.point.x, price);
    });
    return () => {
      resize?.disconnect();
      refreshPointer.current = null;
      element.removeAttribute("data-snapped");
      window.removeEventListener("keydown", modifier);
      window.removeEventListener("keyup", modifier);
      host.removeEventListener("pointermove", motion, true);
      host.removeEventListener("pointerleave", clearTarget);
      clearTarget();
      element.removeEventListener("dblclick", configure, true);
      element.removeEventListener("pointerdown", press, true);
      element.removeEventListener("pointercancel", cancel, true);
      element.removeEventListener("pointerup", release, true);
      element.removeEventListener("pointerleave", clear);
      cursor.removeEventListener("move", receive);
      vertical();
      viewport.current = p.chart.timeScale().getVisibleLogicalRange();
      p.chart.remove();
      plot.current = null;
    };
  }, [light, indicators, cursor, style, scale, inverted, appearance]);
  useEffect(() => {
    plot.current!.update(bars);
    if (viewport.current) {
      plot.current!.chart.timeScale().setVisibleLogicalRange(viewport.current);
      viewport.current = null;
    }
  }, [bars, light, indicators, style, scale, inverted, appearance]);
  useEffect(() => {
    refreshPointer.current?.();
  }, [tool, magnet, weakMagnet, snapStudies, bars]);
  useEffect(() => {
    if (!crosshair) {
      plot.current?.chart.clearCrosshairPosition();
      node.current?.style.removeProperty("--cursor-x");
    }
  }, [crosshair]);

  useEffect(() => {
    if (!sync?.time && !sync?.range) return;
    const p = plot.current!;
    const scale = p.chart.timeScale();
    function focus(event: Event) {
      const { sender, time } = (event as CustomEvent).detail;
      if (sender === p) return;
      const span = scale.getVisibleLogicalRange();
      const bar = candleAt(latest.current, time);
      const index = bar && scale.timeToIndex(bar.time);
      if (!span || index == null) return;
      const half = (span.to - span.from) / 2;
      scale.setVisibleLogicalRange({ from: index - half, to: index + half });
    }
    function broadcast() {
      const range = scale.getVisibleRange();
      if (range)
        cursor.dispatchEvent(new CustomEvent("date-range", { detail: range }));
    }
    function follow(event: Event) {
      const { from, to } = (event as CustomEvent).detail;
      const bars = latest.current;
      const start = Math.max(from, bars[0].time);
      const end = Math.min(to, bars[bars.length - 1].time);
      if (start >= end) return;
      const first = candleAt(bars, start),
        last = candleAt(bars, end);
      if (!first || !last || first.time === last.time) return;
      const current = scale.getVisibleRange();
      if (current?.from !== first.time || current.to !== last.time)
        scale.setVisibleRange({ from: first.time, to: last.time });
    }
    if (sync.time) cursor.addEventListener("focus-time", focus);
    if (sync.range) {
      if (active) {
        scale.subscribeVisibleTimeRangeChange(broadcast);
        cursor.addEventListener("request-range", broadcast);
        broadcast();
      } else {
        cursor.addEventListener("date-range", follow);
        cursor.dispatchEvent(new Event("request-range"));
      }
    }
    return () => {
      cursor.removeEventListener("focus-time", focus);
      cursor.removeEventListener("date-range", follow);
      cursor.removeEventListener("request-range", broadcast);
      if (active && sync.range && plot.current === p)
        scale.unsubscribeVisibleTimeRangeChange(broadcast);
    };
  }, [
    active,
    sync?.time,
    sync?.range,
    cursor,
    light,
    indicators,
    style,
    scale,
    inverted,
    appearance,
  ]);
  useEffect(() => {
    if (reset) plot.current?.chart.timeScale().fitContent();
  }, [reset]);
  useEffect(() => {
    const { price, chart } = plot.current!;
    const cleanup: (() => void)[] = [];
    function level(d: Drawing, value: number, title: string, color: string) {
      const line = price.createPriceLine({
        price: value,
        title,
        color: alpha(color, d.opacity),
        lineVisible: false,
        axisLabelVisible: d.priceLabel !== false,
      });
      cleanup.push(() => price.removePriceLine(line));
    }
    const drawing = layer(
      { price, chart },
      () => latest.current,
      marks,
      selected,
      { up, down },
    );
    overlay.current = drawing;
    cleanup.push(() => drawing.remove());
    for (const d of marks) {
      if (!priceTagged(d)) continue;
      if ((d.kind === "Фибоначчи" || d.kind === "Диапазон") && d.b) {
        for (const { value, title } of retracements(d))
          level(d, value, title, lineColor(d));
      } else {
        level(d, d.a.price, d.kind === "Сигнал" ? d.kind : "", lineColor(d));
        const pos = position(d, risk);
        if (pos && d.b) {
          level(d, d.b.price, "Стоп", down);
          level(d, pos.target, "Цель", up);
        }
      }
    }
    return () => {
      // On a theme or study change the entire old chart is already disposed.
      if (plot.current?.chart === chart) cleanup.forEach((fn) => fn());
    };
  }, [
    marks,
    selected,
    risk,
    light,
    indicators,
    style,
    scale,
    inverted,
    appearance,
    up,
    down,
  ]);
  const hovered =
    hover === undefined ? -1 : bars.findIndex((x) => x.time === hover);
  const index = hovered < 0 ? bars.length - 1 : hovered;
  const b = bars[index];
  const base =
    style === "Бары" && appearance.previousClose
      ? (bars[index - 1]?.close ?? b.open)
      : b.open;
  const priceText = (value: number) =>
    displayPrice(value, appearance.precision);
  return (
    <>
      {(appearance.ohlc || appearance.volume) && (
        <div className="ts-ohlc" style={{ color: b.close >= base ? up : down }}>
          {appearance.ohlc && (
            <>
              <span>O {priceText(b.open)}</span>
              <span>H {priceText(b.high)}</span>
              <span>L {priceText(b.low)}</span>
              <span>C {priceText(b.close)}</span>
            </>
          )}
          {appearance.volume && <span>Объём {fmt(b.volume)}</span>}
        </div>
      )}
      <button
        className="ts-camera"
        title={"Сохранить PNG " + title}
        onClick={download}
      >
        <Camera size={15} />
      </button>
      {quick && (
        <PriceActions
          add={quick}
          target={target}
          symbol={title.split("-")[0]}
        />
      )}
      <div className="ts-chart" data-cursor={tool} ref={node} />
    </>
  );
}
