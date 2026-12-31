"use client";

// Shared pan/zoom/drawing-tools interaction layer for canvas candlestick charts.
// Used by both /dashboard/orderflow and /dashboard/forex so drag-to-pan,
// wheel/edge-drag zoom, magnet snapping and drawing tools behave identically
// everywhere and only need to be fixed once.

import { useCallback, useEffect, useRef } from "react";
import type { RefObject } from "react";
import { findDrawingAt } from "@/components/DrawingOverlay";
import type { DrawingRow, DrawingToolType, DrawingPoint } from "@/lib/drawings";
import { candleAtTime, LINEAR_TIME_AXIS, makeTimeProjection, type Candle, type TimeAxis } from "@/lib/candlestickChart";

export type ChartView = { t0: number; t1: number; y0: number; y1: number };
export type ChartBounds = { t0: number; t1: number; y0: number; y1: number; step: number };
export type ChartLayout = { plotX: number; plotW: number; plotH: number };
type DragState = {
  mx: number;
  my: number;
  mode: "pan" | "zoomX" | "zoomY";
  view: ChartView;
  drawingId?: string;
  originalPoints?: DrawingPoint[];
};
type DrawingResizeState = {
  drawingId: string;
  /** Какую ручку прямоугольника тянем: 0..3 — углы, 4..7 — середины сторон
   *  (см. RECT_HANDLE_EDGES и findDrawingAt). */
  handleIdx: number;
  origMinT: number;
  origMaxT: number;
  origMinPrice: number;
  origMaxPrice: number;
  originalPoints: DrawingPoint[];
};

/** Какие грани прямоугольника двигает ручка. Ручки середин сторон меняют
 *  ровно одну координату (как в TradingView): боковые — только время,
 *  верх/низ — только цену, поэтому «растянуть вбок» не трогает цены. */
type RectEdges = { left?: true; right?: true; top?: true; bottom?: true };
const RECT_HANDLE_EDGES: RectEdges[] = [
  { left: true, top: true },     // 0 TL
  { right: true, top: true },    // 1 TR
  { left: true, bottom: true },  // 2 BL
  { right: true, bottom: true }, // 3 BR
  { left: true },                // 4 левая сторона
  { right: true },               // 5 правая
  { top: true },                 // 6 верх
  { bottom: true },              // 7 низ
];
const RECT_HANDLE_CURSORS = [
  "nwse-resize", "nesw-resize", "nesw-resize", "nwse-resize",
  "ew-resize", "ew-resize", "ns-resize", "ns-resize",
];
type DrawingDragState = { drawingId: string; dx: number; dy: number; originalPoints: DrawingPoint[] };

const ZOOM_IN_LIMIT = 1;
const ZOOM_OUT_LIMIT = 2;
// По времени отдалять дальше загруженной истории незачем: лишнее окно — это
// пустота по краям. Дальше пускает догрузка истории, которая расширяет границы.
const TIME_ZOOM_OUT_LIMIT = 1.1;
// Сколько пустого места (доля ширины окна) можно оставить справа от последней
// свечи. Без ограничения отдаление уводило свечи в левый угол, а справа
// оставалась неделя пустоты.
const RIGHT_EDGE_PADDING_FRACTION = 0.2;
// Запас по цене (доля диапазона свечей), когда шкала раздвигается под них.
const PRICE_FIT_PADDING = 0.05;

/** Snap a chart-space point to the nearest candle's high/low, if magnet is enabled. */
export function snapToCandle(
  t: number,
  price: number,
  candles: Candle[],
  magnet: boolean,
  stepMs?: number,
): { t: number; price: number } {
  if (!magnet || !candles.length) return { t, price };
  let nearest: Candle;
  if (stepMs !== undefined) {
    const bar = candleAtTime(candles, t, stepMs);
    if (!bar) return { t, price };
    nearest = bar;
  } else {
    nearest = candles[0];
    let minDist = Math.abs(t - nearest.t);
    for (const c of candles) {
      const d = Math.abs(t - c.t);
      if (d < minDist) { minDist = d; nearest = c; }
    }
    const step = candles.length > 1 ? candles[1].t - candles[0].t : 60000;
    if (minDist >= step * 0.5) return { t, price };
  }
  const range = nearest.h - nearest.l || 1;
  const snapPriceThreshold = range * 0.6;
  const distHigh = Math.abs(price - nearest.h);
  const distLow = Math.abs(price - nearest.l);
  const snappedPrice = distHigh < snapPriceThreshold ? nearest.h : distLow < snapPriceThreshold ? nearest.l : price;
  return { t: nearest.t + (stepMs ?? 0) / 2, price: snappedPrice };
}

export interface ChartInteractionsOptions {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  getCandles: () => Candle[];
  /** Для рядов с перерывами привязываемся к центру бара заданного интервала. */
  candleStepMs?: number;
  getDrawings: () => DrawingRow[];
  showDrawings: boolean;
  magnet: boolean;
  /** Блокирует выбор/перетаскивание/ресайз существующих рисунков (клик по ним
   * ведёт себя как клик по пустому месту — пан/зум). Не влияет на создание
   * новых рисунков активным инструментом. */
  locked: boolean;
  activeTool: DrawingToolType | null;
  setActiveTool: (tool: DrawingToolType | null) => void;
  drawingPoints: DrawingPoint[];
  setDrawingPoints: (points: DrawingPoint[]) => void;
  selectedDrawingId: string | null;
  setSelectedDrawingId: (id: string | null) => void;
  setShowDrawingEditor: (v: boolean) => void;
  saveDrawing: (toolType: DrawingToolType, points: DrawingPoint[]) => void;
  updateDrawing: (id: string, points: DrawingPoint[]) => void;
  redraw: (inspectClick?: boolean) => void;
  clearInspection?: () => void;
  /** true, если в БД может быть ещё более старая история (не упёрлись в реальный край). */
  getHasMoreHistory?: () => boolean;
  /** Запросить дозагрузку более старых свечей — вызывается при приближении
   * pan/zoom к левому краю уже загруженных данных. Дедуп "уже грузим" и
   * реальную загрузку делает вызывающая сторона (страница); хук только
   * троттлит частоту вызовов. */
  onNeedHistory?: () => void;
  /** Вызывается сразу после того, как перетаскивание/ресайз рисунка сохранены
   * (updateDrawing уже вызван) — previousPoints это геометрия ДО перетаскивания,
   * чтобы вызывающая сторона могла реализовать "отменить последнее перемещение". */
  onDrawingMoved?: (id: string, previousPoints: DrawingPoint[]) => void;
  /** Delete/Backspace на клавиатуре при выбранном рисунке (если !locked). */
  onDeleteSelected?: () => void;
  /** Ось времени графика. Для форекса она сжимает выходные (см. buildTimeAxis),
   * поэтому ВСЕ пересчёты «пиксель ↔ время» здесь обязаны идти через неё:
   * иначе курсор, перетаскивание и зум промахиваются мимо свечей ровно на
   * ширину схлопнутых промежутков. По умолчанию — линейная (крипта, 24/7). */
  getTimeAxis?: () => TimeAxis;
}

// Доля видимого окна от левого края загруженных данных, при приближении к
// которой запрашивается более старая история — не ждём упора в самый край
// (известная грабля из прошлого lazy-loading фикса форекса: порог "впритык"
// даёт заметный рывок/пустоту, пока грузится ответ).
const HISTORY_TRIGGER_FRACTION = 0.3;
// Не долбим бэкенд на каждый mousemove/wheel-тик при быстром скролле.
const HISTORY_TRIGGER_THROTTLE_MS = 400;
// Запас слева от самой первой свечи (в долях ширины видимого окна), когда
// история реально закончилась — иначе первая свеча прилипает ровно к краю.
const EDGE_PADDING_FRACTION = 0.1;

export function useChartInteractions(opts: ChartInteractionsOptions) {
  const optsRef = useRef(opts);
  // «Последние пропсы» для обработчиков мыши: колбэки создаются один раз
  // (пустые зависимости ниже), а данные графика меняются на каждый кадр.
  // Через useEffect значение отставало бы на рендер — курсор ловил бы старую
  // свечу.
  // eslint-disable-next-line react-hooks/refs -- latest-props ref for stable handlers
  optsRef.current = opts;

  // Ось и проекция окна на пиксели — единая точка пересчёта для всего хука.
  const axisOf = useCallback(() => optsRef.current.getTimeAxis?.() ?? LINEAR_TIME_AXIS, []);
  const projOf = useCallback((view: ChartView, lay: ChartLayout) =>
    makeTimeProjection(axisOf(), view.t0, view.t1, lay.plotX, lay.plotW), [axisOf]);

  const viewRef = useRef<ChartView | null>(null);
  const layoutRef = useRef<ChartLayout | null>(null);
  const boundsRef = useRef<ChartBounds | null>(null);
  const hoverRef = useRef<{ mx: number; my: number } | null>(null);
  const snappedRef = useRef<{ t: number; price: number } | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const skipClick = useRef(false);
  const drawingDragRef = useRef<DrawingDragState | null>(null);
  const drawingResizeRef = useRef<DrawingResizeState | null>(null);
  const lastHistoryTriggerRef = useRef(0);
  const rafPendingRef = useRef(false);

  // Коалесирует несколько redraw() за один кадр в один вызов — mousemove/wheel
  // могут стрелять чаще, чем браузер успевает рисовать (60-120+ раз/сек).
  const scheduleRedraw = useCallback(() => {
    if (rafPendingRef.current) return;
    rafPendingRef.current = true;
    requestAnimationFrame(() => {
      rafPendingRef.current = false;
      optsRef.current.redraw();
    });
  }, []);

  const maybeTriggerHistory = useCallback((view: ChartView) => {
    const o = optsRef.current;
    if (!o.onNeedHistory || !o.getHasMoreHistory?.()) return;
    const b = boundsRef.current;
    if (!b) return;
    // Ширину окна и расстояние до края данных меряем в «торговом» времени:
    // на линейной оси попавшие в окно выходные раздували бы span, и догрузка
    // истории срабатывала бы раньше времени.
    const axis = axisOf();
    const span = axis.compress(view.t1) - axis.compress(view.t0) || 1;
    if (axis.compress(view.t0) - axis.compress(b.t0) > span * HISTORY_TRIGGER_FRACTION) return;
    const now = Date.now();
    if (now - lastHistoryTriggerRef.current < HISTORY_TRIGGER_THROTTLE_MS) return;
    lastHistoryTriggerRef.current = now;
    o.onNeedHistory();
  }, [axisOf]);

  // Не даёт панорамировать/зумить левее реально загруженных данных
  // (boundsRef.t0) — иначе пользователь утаскивает окно в пустоту раньше
  // того, что вообще есть в БД/подгружено на клиенте, и видит чёрный холст
  // с "Загрузка истории", хотя грузить уже нечего (или ещё не подгрузилось).
  // Сдвигает t0/t1 на одну и ту же дельту, чтобы не менять масштаб (span).
  //
  // Когда история действительно кончилась (getHasMoreHistory() === false —
  // настоящий край, не просто "ещё не подгрузили"), даём небольшой запас
  // (EDGE_PADDING_FRACTION) влево от первой свечи — иначе она прилипает
  // ровно к краю графика без всякого отступа.
  const clampToBounds = useCallback((view: ChartView): ChartView => {
    const b = boundsRef.current;
    if (!b) return view;
    const o = optsRef.current;
    const atRealEdge = o.getHasMoreHistory ? !o.getHasMoreHistory() : false;
    const axis = axisOf();
    const c0 = axis.compress(view.t0);
    const c1 = axis.compress(view.t1);
    const span = c1 - c0 || 1;
    const minC0 = axis.compress(b.t0) - (atRealEdge ? span * EDGE_PADDING_FRACTION : 0);
    // Правый край — не дальше запаса за последней свечой. Проверяется первым:
    // если окно шире данных, левый край важнее (там догружается история).
    const candles = o.getCandles();
    const lastT = candles.length ? candles[candles.length - 1].t : b.t1;
    const maxC1 = axis.compress(lastT) + span * RIGHT_EDGE_PADDING_FRACTION;
    if (c1 > maxC1) {
      const back = Math.min(c1 - maxC1, Math.max(0, c0 - minC0));
      if (back > 0) return { ...view, t0: axis.expand(c0 - back), t1: axis.expand(c1 - back) };
    }
    if (c0 >= minC0) return view;
    // Сдвигаем окно в сжатом времени и разворачиваем обратно — иначе одинаковая
    // добавка в реальных мс давала бы разный сдвиг слева и справа от выходных.
    const shift = minC0 - c0;
    return { ...view, t0: axis.expand(c0 + shift), t1: axis.expand(c1 + shift) };
  }, [axisOf]);

  // Растягивание по времени шкалу цены не трогает — но если в новое окно
  // попали свечи выше или ниже видимой цены, шкала раздвигается ровно под них.
  // Иначе при отдалении свечи уходили за верх и низ графика. Только
  // раздвигается, никогда не сжимается: растяжку по цене, сделанную на шкале
  // справа, это не сбрасывает.
  const fitPriceToCandles = useCallback((view: ChartView): ChartView => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const k of optsRef.current.getCandles()) {
      if (k.t < view.t0 || k.t > view.t1) continue;
      if (k.l < lo) lo = k.l;
      if (k.h > hi) hi = k.h;
    }
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) return view;
    if (lo >= view.y0 && hi <= view.y1) return view;
    const pad = (hi - lo) * PRICE_FIT_PADDING;
    return { ...view, y0: Math.min(view.y0, lo - pad), y1: Math.max(view.y1, hi + pad) };
  }, []);

  const onMove = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    const o = optsRef.current;
    const rect = e.currentTarget.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    hoverRef.current = { mx, my };
    const drag = dragRef.current;
    if (drag && Math.hypot(mx - drag.mx, my - drag.my) > 3) skipClick.current = true;
    const lay = layoutRef.current;
    const candles = o.getCandles();
    const magnet = o.magnet;

    if (o.activeTool && lay && mx >= lay.plotX && mx <= lay.plotX + lay.plotW && my >= 0 && my <= lay.plotH) {
      const cv = o.canvasRef.current;
      if (cv) cv.style.cursor = "crosshair";
      const v = viewRef.current;
      if (v && candles.length) {
        const yspan = v.y1 - v.y0 || 1;
        const t = projOf(v, lay).invX(mx);
        const price = v.y1 - (my / lay.plotH) * yspan;
        snappedRef.current = snapToCandle(t, price, candles, magnet, o.candleStepMs);
      } else {
        snappedRef.current = null;
      }
      scheduleRedraw();
      return;
    }

    if (drag && lay) {
      if (drag.drawingId) {
        const v = viewRef.current;
        if (v) {
          const proj = projOf(v, lay);
          const yspan = v.y1 - v.y0 || 1;
          const cv = o.canvasRef.current;
          if (drawingResizeRef.current) {
            const rs = drawingResizeRef.current;
            const edges = RECT_HANDLE_EDGES[rs.handleIdx] ?? RECT_HANDLE_EDGES[0];
            const movesT = !!(edges.left || edges.right);
            const movesP = !!(edges.top || edges.bottom);
            let tChart = proj.invX(mx);
            let priceChart = v.y1 - (my / lay.plotH) * yspan;
            // Магнит применяем только к той оси, которую реально тянем: иначе
            // боковая ручка утаскивала бы цену на high/low ближайшей свечи,
            // хотя цена при растяжении по времени меняться не должна.
            if (magnet && candles.length) {
              const snapped = snapToCandle(tChart, priceChart, candles, true, o.candleStepMs);
              snappedRef.current = {
                t: movesT ? snapped.t : tChart,
                price: movesP ? snapped.price : priceChart,
              };
              if (movesT) tChart = snapped.t;
              if (movesP) priceChart = snapped.price;
            }
            // Неподвижные грани берём из исходных чисел, а не пересчитываем из
            // пикселей — иначе цена «плыла» бы на округлениях price → y → price.
            drawingDragRef.current = {
              drawingId: rs.drawingId,
              dx: 0, dy: 0,
              originalPoints: [
                {
                  t: edges.left ? Math.round(tChart) : rs.origMinT,
                  price: edges.top ? priceChart : rs.origMaxPrice,
                },
                {
                  t: edges.right ? Math.round(tChart) : rs.origMaxT,
                  price: edges.bottom ? priceChart : rs.origMinPrice,
                },
              ],
            };
            if (cv) cv.style.cursor = RECT_HANDLE_CURSORS[rs.handleIdx] ?? "nwse-resize";
            scheduleRedraw();
            return;
          }
          // Горизонтальный сдвиг считаем в «торговом» времени и переводим в
          // реальные мс по якорной точке: на сжатой оси одинаковый сдвиг в
          // пикселях — это разное число реальных мс до и после выходных.
          const anchorT = drag.originalPoints?.[0]?.t ?? drag.view.t0;
          const axis = axisOf();
          const cdx = ((mx - drag.mx) / lay.plotW) * proj.cspan;
          const dx = axis.expand(axis.compress(anchorT) + cdx) - anchorT;
          const dy = ((my - drag.my) / lay.plotH) * yspan;
          if (magnet && candles.length && drag.originalPoints?.length) {
            const anchor = drag.originalPoints[0];
            const endT = anchor.t + dx;
            const endPrice = anchor.price - dy;
            const snapped = snapToCandle(endT, endPrice, candles, true, o.candleStepMs);
            const snappedDx = snapped.t - anchor.t;
            const snappedDy = anchor.price - snapped.price;
            snappedRef.current = snapped;
            drawingDragRef.current = {
              drawingId: drag.drawingId,
              dx: snappedDx,
              dy: snappedDy,
              originalPoints: drag.originalPoints ?? [],
            };
            scheduleRedraw();
            return;
          }
          drawingDragRef.current = {
            drawingId: drag.drawingId,
            dx, dy,
            originalPoints: drag.originalPoints ?? [],
          };
          scheduleRedraw();
          return;
        }
      } else if (drag.mode === "zoomY") {
        const f = Math.exp((my - drag.my) * 0.006);
        const cy = (drag.view.y0 + drag.view.y1) / 2;
        const b = boundsRef.current;
        const minP = b ? (b.y1 - b.y0) * 0.05 * ZOOM_IN_LIMIT : 0;
        const maxP = b ? (b.y1 - b.y0) * ZOOM_OUT_LIMIT : Infinity;
        const span = Math.min(maxP, Math.max(minP, (drag.view.y1 - drag.view.y0) * f));
        viewRef.current = { ...drag.view, y0: cy - span / 2, y1: cy + span / 2 };
      } else if (drag.mode === "zoomX") {
        const f = Math.exp(-(mx - drag.mx) * 0.006);
        const axis = axisOf();
        const c0 = axis.compress(drag.view.t0);
        const c1 = axis.compress(drag.view.t1);
        const cx = (c0 + c1) / 2;
        const b = boundsRef.current;
        const minT = b ? b.step * 3 * ZOOM_IN_LIMIT : 0;
        const maxT = b ? (axis.compress(b.t1) - axis.compress(b.t0)) * TIME_ZOOM_OUT_LIMIT : Infinity;
        const span = Math.min(maxT, Math.max(minT, (c1 - c0) * f));
        viewRef.current = fitPriceToCandles(clampToBounds({
          ...drag.view,
          t0: axis.expand(cx - span / 2),
          t1: axis.expand(cx + span / 2),
        }));
        maybeTriggerHistory(viewRef.current);
      } else {
        const axis = axisOf();
        const c0 = axis.compress(drag.view.t0);
        const c1 = axis.compress(drag.view.t1);
        const dt = ((mx - drag.mx) / lay.plotW) * (c1 - c0);
        const dp = ((my - drag.my) / lay.plotH) * (drag.view.y1 - drag.view.y0);
        viewRef.current = clampToBounds({
          t0: axis.expand(c0 - dt),
          t1: axis.expand(c1 - dt),
          y0: drag.view.y0 + dp,
          y1: drag.view.y1 + dp,
        });
        maybeTriggerHistory(viewRef.current);
      }
      scheduleRedraw();
    } else {
      const cv = o.canvasRef.current;
      if (lay && cv) {
        const drawings = o.getDrawings();
        if (!o.activeTool && o.showDrawings && drawings.length > 0) {
          const v = viewRef.current;
          if (v) {
            const yspan = v.y1 - v.y0 || 1;
            const sxLocal = projOf(v, lay).sx;
            const syLocal = (p: number) => lay.plotH - ((p - v.y0) / yspan) * lay.plotH;
            const hit = findDrawingAt(mx, my, drawings, sxLocal, syLocal, lay.plotX, lay.plotW, lay.plotH);
            if (hit) {
              // Курсор-стрелка ресайза только у ручек прямоугольника: у линий
              // pointIdx=0 — это сама точка, тащить её «по диагонали» нечего.
              cv.style.cursor =
                hit.toolType === "rectangle" && hit.pointIdx >= 0
                  ? RECT_HANDLE_CURSORS[hit.pointIdx] ?? "pointer"
                  : "pointer";
            } else {
              cv.style.cursor = mx >= lay.plotX + lay.plotW ? "ns-resize" : my >= lay.plotH - 8 ? "ew-resize" : "default";
            }
          }
        } else {
          cv.style.cursor = mx >= lay.plotX + lay.plotW ? "ns-resize" : my >= lay.plotH - 8 ? "ew-resize" : "default";
        }
      }
      scheduleRedraw();
    }
  }, [axisOf, clampToBounds, fitPriceToCandles, maybeTriggerHistory, projOf, scheduleRedraw]);

  const onLeave = useCallback((event?: React.MouseEvent) => {
    // Keep the inspected candle when moving directly to the pin button.
    dragRef.current = null;
    drawingResizeRef.current = null;
    if (event?.relatedTarget instanceof Element && event.relatedTarget.closest("[data-chart-header]")) return;
    hoverRef.current = null;
    scheduleRedraw();
  }, [scheduleRedraw]);

  const onDown = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    const o = optsRef.current;
    skipClick.current = true;
    const rect = e.currentTarget.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const lay = layoutRef.current;
    if (!lay) {
      if (viewRef.current) {
        dragRef.current = { mx, my, mode: "pan", view: { ...viewRef.current } };
      }
      return;
    }

    if (o.activeTool && mx >= lay.plotX && mx <= lay.plotX + lay.plotW && my >= 0 && my <= lay.plotH) {
      const v = viewRef.current;
      if (!v) return;
      const yspan = v.y1 - v.y0 || 1;
      const t = projOf(v, lay).invX(mx);
      const price = v.y1 - (my / lay.plotH) * yspan;
      const candles = o.getCandles();
      const snapped = snapToCandle(t, price, candles, o.magnet, o.candleStepMs);

      if (o.activeTool === "horizontal_line" || o.activeTool === "horizontal_ray") {
        o.saveDrawing(o.activeTool, [{ t: Math.round(snapped.t), price: snapped.price }]);
        o.setActiveTool(null);
        return;
      }

      if (o.drawingPoints.length === 0) {
        o.setDrawingPoints([{ t: Math.round(snapped.t), price: snapped.price }]);
      } else {
        o.saveDrawing(o.activeTool, [...o.drawingPoints, { t: Math.round(snapped.t), price: snapped.price }]);
        o.setDrawingPoints([]);
        o.setActiveTool(null);
      }
      return;
    }

    const drawings = o.getDrawings();
    if (!o.locked && !o.activeTool && o.showDrawings && drawings.length > 0 && mx >= lay.plotX && mx <= lay.plotX + lay.plotW && my >= 0 && my <= lay.plotH) {
      const v = viewRef.current;
      if (v) {
        const yspan = v.y1 - v.y0 || 1;
        const sxLocal = projOf(v, lay).sx;
        const syLocal = (p: number) => lay.plotH - ((p - v.y0) / yspan) * lay.plotH;
        const hit = findDrawingAt(mx, my, drawings, sxLocal, syLocal, lay.plotX, lay.plotW, lay.plotH);
        if (hit) {
          o.setSelectedDrawingId(hit.id);
          o.setShowDrawingEditor(true);
          const hitDrawing = drawings.find((d) => d.id === hit.id);
          let originalPoints: DrawingPoint[] = [];
          if (hitDrawing?.points) {
            try { originalPoints = JSON.parse(hitDrawing.points); } catch { /* ignore */ }
          }
          drawingDragRef.current = null;
          drawingResizeRef.current = null;
          if (hitDrawing?.toolType === "rectangle" && hit.pointIdx >= 0 && hit.pointIdx < RECT_HANDLE_EDGES.length && originalPoints.length >= 2) {
            const minT = Math.min(originalPoints[0].t, originalPoints[1].t);
            const maxT = Math.max(originalPoints[0].t, originalPoints[1].t);
            const minPrice = Math.min(originalPoints[0].price, originalPoints[1].price);
            const maxPrice = Math.max(originalPoints[0].price, originalPoints[1].price);
            drawingResizeRef.current = {
              drawingId: hit.id,
              handleIdx: hit.pointIdx,
              origMinT: minT, origMaxT: maxT,
              origMinPrice: minPrice, origMaxPrice: maxPrice,
              originalPoints,
            };
            if (!dragRef.current) {
              dragRef.current = { mx, my, mode: "pan", view: { ...v }, drawingId: hit.id, originalPoints };
            }
            return;
          }
          if (!dragRef.current) {
            dragRef.current = { mx, my, mode: "pan", view: { ...v }, drawingId: hit.id, originalPoints };
          }
          return;
        }
      }
    }
    if (o.selectedDrawingId && !o.activeTool) {
      o.setSelectedDrawingId(null);
      o.setShowDrawingEditor(false);
      drawingResizeRef.current = null;
    }

    if (viewRef.current) {
      const v2 = viewRef.current;
      const mode2: "pan" | "zoomX" | "zoomY" =
        mx >= lay.plotX + lay.plotW ? "zoomY" : my >= lay.plotH - 8 ? "zoomX" : "pan";
      skipClick.current = mode2 !== "pan" || !!o.activeTool || !!o.selectedDrawingId;
      dragRef.current = { mx, my, mode: mode2, view: { ...v2 } };
    }
  }, [projOf]);

  const onUp = useCallback(() => {
    const o = optsRef.current;
    const dd = drawingDragRef.current;
    const rs = drawingResizeRef.current;
    if (dd && dd.originalPoints.length > 0) {
      if (rs) {
        // При ресайзе dd.originalPoints уже перезаписан новой (растянутой)
        // геометрией в onMove — истинное "до" лежит в rs.originalPoints.
        o.updateDrawing(dd.drawingId, dd.originalPoints);
        o.onDrawingMoved?.(dd.drawingId, rs.originalPoints);
      } else {
        const newPoints = dd.originalPoints.map((p) => ({
          t: Math.round(p.t + dd.dx),
          price: p.price - dd.dy,
        }));
        o.updateDrawing(dd.drawingId, newPoints);
        o.onDrawingMoved?.(dd.drawingId, dd.originalPoints);
      }
    }
    drawingDragRef.current = null;
    drawingResizeRef.current = null;
    dragRef.current = null;
  }, []);

  const onClick = useCallback((event: React.MouseEvent<HTMLCanvasElement>) => {
    const o = optsRef.current;
    const lay = layoutRef.current;
    if (skipClick.current || o.activeTool || !lay || event.detail > 1) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const mx = event.clientX - rect.left, my = event.clientY - rect.top;
    if (mx < lay.plotX || mx > lay.plotX + lay.plotW || my < 0 || my > lay.plotH) return;
    hoverRef.current = { mx, my };
    o.redraw(true);
  }, []);

  const onKeyDown = useCallback((event: React.KeyboardEvent<HTMLCanvasElement>) => {
    const o = optsRef.current;
    const v = viewRef.current, lay = layoutRef.current;
    if (!v || !lay || o.activeTool || o.selectedDrawingId || event.altKey || event.metaKey || event.ctrlKey) return;
    if (event.key === "Enter" && hoverRef.current) {
      event.preventDefault();
      o.redraw(true);
      return;
    }
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Enter"].includes(event.key)) return;
    const bars = o.getCandles();
    if (!bars.length) return;
    event.preventDefault();
    const { sx, invX } = projOf(v, lay);
    const step = o.candleStepMs ?? boundsRef.current?.step ?? 60000;
    const hover = hoverRef.current;
    const time = hover ? invX(hover.mx) : v.t1;
    const current = candleAtTime(bars, time, step) ?? bars.findLast(b => b.t <= time) ?? bars[0];
    const offset = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
    const bar = bars[bars.indexOf(current) + offset] ?? current;
    const mx = Math.max(lay.plotX, Math.min(lay.plotX + lay.plotW, sx(bar.t + step / 2)));
    const y = !offset && hover ? hover.my : (v.y1 - bar.c) / (v.y1 - v.y0 || 1) * lay.plotH;
    const dy = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
    hoverRef.current = { mx, my: Math.max(0, Math.min(lay.plotH, y + dy * lay.plotH / 32)) };
    if (event.key === "Enter") o.redraw(true);
    else {
      o.clearInspection?.();
      scheduleRedraw();
    }
  }, [projOf, scheduleRedraw]);

  const onDouble = useCallback(() => {
    optsRef.current.clearInspection?.();
    viewRef.current = null;
    optsRef.current.redraw();
  }, []);

  const zoomTime = useCallback((factor: number, anchor = 0.5) => {
    const v = viewRef.current;
    if (!v) return;
    const axis = axisOf();
    const b = boundsRef.current;
    const start = axis.compress(v.t0);
    const span = axis.compress(v.t1) - start;
    const cursor = start + anchor * span;
    const max = b ? (axis.compress(b.t1) - axis.compress(b.t0)) * TIME_ZOOM_OUT_LIMIT : Infinity;
    const min = b ? b.step * 3 * ZOOM_IN_LIMIT : 0;
    const width = Math.min(max, Math.max(min, span * factor));
    const next = fitPriceToCandles(clampToBounds({
      ...v, t0: axis.expand(cursor - anchor * width), t1: axis.expand(cursor + (1 - anchor) * width),
    }));
    viewRef.current = next;
    maybeTriggerHistory(next);
    scheduleRedraw();
  }, [axisOf, clampToBounds, fitPriceToCandles, maybeTriggerHistory, scheduleRedraw]);

  useEffect(() => {
    const cv = opts.canvasRef.current;
    if (!cv) return;
    const onWheel = (e: WheelEvent) => {
      if (!viewRef.current || !layoutRef.current) return;
      e.preventDefault();
      const rect = cv.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const { plotX, plotW, plotH } = layoutRef.current;
      const v = viewRef.current;
      const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      const factor = delta > 0 ? 1.1 : 0.9;
      const fx = Math.min(1, Math.max(0, (mx - plotX) / plotW));
      const fy = Math.min(1, Math.max(0, my / plotH));
      const b = boundsRef.current;
      if (mx < plotX + plotW) {
        zoomTime(factor, fx);
        return;
      }
      const maxPSpan = b ? (b.y1 - b.y0) * ZOOM_OUT_LIMIT : Infinity;
      const minPSpan = b ? (b.y1 - b.y0) * 0.05 * ZOOM_IN_LIMIT : 0;
      const clamp = (val: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, val));

      // Колесо над графиком растягивает/сжимает ТОЛЬКО время, цена не
      // трогается; над шкалой цены справа — только цену. Раньше колесо
      // приближало обе оси сразу, и график «отдалялся», а не растягивался.
      const pcur = v.y1 - fy * (v.y1 - v.y0);
      const pspan = clamp((v.y1 - v.y0) * factor, minPSpan, maxPSpan);
      const next = clampToBounds({ ...v, y1: pcur + fy * pspan, y0: pcur - (1 - fy) * pspan });
      viewRef.current = next;
      maybeTriggerHistory(next);
      scheduleRedraw();
    };
    cv.addEventListener("wheel", onWheel, { passive: false });
    return () => cv.removeEventListener("wheel", onWheel);
    // Canvas can be mounted after a spinner. Reading ref.current during
    // render misses that transition until the next network update.
  });

  // Delete/Backspace удаляет выбранный рисунок — не срабатывает, пока фокус
  // в текстовом поле (например, в другой части страницы), и не срабатывает
  // при locked (согласуется с блокировкой drag/resize в onDown выше).
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Delete" && e.key !== "Backspace") return;
      const o = optsRef.current;
      if (o.locked || !o.selectedDrawingId || !o.onDeleteSelected) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || target?.isContentEditable) return;
      e.preventDefault();
      o.onDeleteSelected();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return {
    viewRef, layoutRef, boundsRef, hoverRef, snappedRef, dragRef, drawingDragRef, drawingResizeRef,
    onMove, onLeave, onDown, onUp, onDouble, onClick, onKeyDown, zoomTime, scheduleRedraw,
  };
}
