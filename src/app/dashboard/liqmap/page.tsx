"use client";

import { useDashboardLoad } from "../useDashboardLoad";

import { useCallback, useEffect, useRef, useState } from "react";
import clsx from "clsx";
import { ChartRuler, type RulerHandle } from "@/components/ChartRuler";
import { Flame, RefreshCw, Maximize2, ShieldAlert } from "lucide-react";
import SearchSelect from "@/components/SearchSelect";
import FullscreenButton from "@/components/FullscreenButton";
import TimeframeRail from "@/components/TimeframeRail";
import { drawTimeCrosshairTag, fmtCrosshairLabel, drawChartWatermarks, CHART_COLORS, setChartTheme } from "@/lib/candlestickChart";
import { apiMessage } from "@/lib/i18n/apiMessage";
import { useI18n } from "@/lib/i18n/provider";
import { Select } from "@/components/Select";
import { useTheme } from "@/components/ThemeProvider";
import { zonedParts } from "@/lib/timezone";
import { useFullscreen } from "@/lib/useFullscreen";
import { useWakeLock } from "@/lib/useWakeLock";
import { readChartPrefs, writeChartPrefs, prefString } from "@/lib/chartPrefs";

type Candle = { t: number; o: number; h: number; l: number; c: number };
type Heatmap = {
  priceMin: number; priceMax: number; bins: number; cols: number;
  grid: number[][]; maxVal: number; price: number; candles: Candle[];
};
type Resp = { exchange: string; symbol: string; tf: string; heatmap: Heatmap };

const EXCHANGES = ["binance", "bybit", "okx"] as const;
/** Ключ настроек панели карты в localStorage (см. lib/chartPrefs.ts). */
const PREFS_KEY = "liqmap.settings";
// We fetch ~2x history; show the recent half by default (same density as before),
// older bars are reachable by dragging the chart left.
const DEFAULT_X0 = 0.5;
// Нижняя граница ширины окна при зуме (доля полного диапазона) — без неё
// колесо/драг по оси зумят «в бесконечность» и график превращается в кашу из
// одного растянутого пикселя.
const MIN_ZOOM_SPAN_FRAC = 0.15;
// Диапазон priceMin..priceMax уже подобран так, чтобы покрывать самые дальние
// полосы ликвидации (см. MAX_LEV_DIST в lib/liqmap.ts) — то есть вся эта
// область и так закрашена. Зумить наружу ЗА её пределы смысла нет: там нет
// данных, и получаются пустые чёрные полосы сверху/снизу. Поэтому зум по Y не
// выходит за priceMin..priceMax (множитель 1 = как раз полный диапазон).
const MAX_Y_ZOOM_OUT_MULT = 1;
const TFS = ["1d", "2d", "7d", "1M", "3M"] as const;
const FALLBACK_SYMBOLS = ["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT", "DOGEUSDT"];

// Viridis palette (dark purple → blue → teal → green → yellow), opaque — matches
// the CoinGlass look where the whole field is coloured, bright = more liquidity.
const STOPS: [number, [number, number, number]][] = [
  [0.0, [68, 1, 84]],
  [0.25, [59, 82, 139]],
  [0.5, [33, 145, 140]],
  [0.75, [94, 201, 98]],
  [1.0, [253, 231, 37]],
];
function rampRgb(t: number): [number, number, number] {
  const x = Math.max(0, Math.min(1, t));
  for (let i = 1; i < STOPS.length; i++) {
    if (x <= STOPS[i][0]) {
      const [a0, c0] = STOPS[i - 1];
      const [a1, c1] = STOPS[i];
      const f = (x - a0) / (a1 - a0 || 1);
      return [
        Math.round(c0[0] + (c1[0] - c0[0]) * f),
        Math.round(c0[1] + (c1[1] - c0[1]) * f),
        Math.round(c0[2] + (c1[2] - c0[2]) * f),
      ];
    }
  }
  return [253, 231, 37];
}
function fmtP(p: number): string {
  if (p >= 1000) return Math.round(p).toLocaleString("en-US");
  if (p >= 1) return p.toFixed(2);
  return p.toPrecision(4);
}
function fmtVal(v: number): string {
  if (v >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(2)}K`;
  return String(Math.round(v));
}
type View = { x0: number; x1: number; y0: number; y1: number };

// Render the grid into a cols×bins offscreen canvas (row 0 = top = high price);
// drawImage then scales it up with bilinear smoothing for the soft band look.
function buildOffscreen(hm: Heatmap): HTMLCanvasElement {
  const cv = document.createElement("canvas");
  cv.width = hm.cols;
  cv.height = hm.bins;
  const ctx = cv.getContext("2d")!;
  const img = ctx.createImageData(hm.cols, hm.bins);
  for (let c = 0; c < hm.cols; c++) {
    const col = hm.grid[c];
    for (let b = 0; b < hm.bins; b++) {
      const t = hm.maxVal ? Math.sqrt(col[b] / hm.maxVal) : 0;
      const [r, g, bl] = rampRgb(t);
      const row = hm.bins - 1 - b; // high price at top
      const idx = (row * hm.cols + c) * 4;
      img.data[idx] = r;
      img.data[idx + 1] = g;
      img.data[idx + 2] = bl;
      img.data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return cv;
}

export default function LiqMapPage() {
  const { t, timezone, locale } = useI18n();
  const { theme } = useTheme();
  setChartTheme(theme);
  // Общий выключатель раздела из /admin/features (liqmap) — см. пояснение у
  // такой же проверки в dashboard/orderflow/page.tsx.
  const [featureBlocked, setFeatureBlocked] = useState(false);
  useEffect(() => {
    let alive = true;
    fetch("/api/features?key=liqmap")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (alive && j && j.value?.enabled === false) setFeatureBlocked(true);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  const [exchange, setExchange] = useState<string>("binance");
  const [symbol, setSymbol] = useState("BTCUSDT");
  const [symbols, setSymbols] = useState<string[]>(FALLBACK_SYMBOLS);
  const [tf, setTf] = useState<string>("7d");
  // Биржа, монета и глубина карты переживают перезагрузку (см. lib/chartPrefs.ts):
  // открыв карту второй раз, человек ждёт тот же экран, что закрыл. Пока
  // настройки не прочитаны, запрос не уходит — иначе он ушёл бы за дефолтным
  // BTCUSDT 7d, и карта успела бы моргнуть чужими данными.
  const [hydrated, setHydrated] = useState(false);
  const [data, setData] = useState<Resp | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [favorites, setFavorites] = useState<string[]>([]);
  // Разворот карты на весь экран (та же кнопка на /dashboard/forex и
  // /dashboard/orderflow).
  const { ref: fsRef, active: fsActive, toggle: fsToggle } = useFullscreen<HTMLDivElement>();
  // Пока график открыт, монитор не гаснет (см. lib/useWakeLock.ts).
  useWakeLock();

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const ruler = useRef<RulerHandle>(null);
  const viewRef = useRef<View>({ x0: 0, x1: 1, y0: 0, y1: 1 });
  const dragRef = useRef<{ x: number; y: number } | null>(null);
  // Drag mode: over the right price axis → vertical (price) zoom; over the
  // bottom time axis → horizontal (time) zoom; inside the plot → pan.
  const dragModeRef = useRef<"pan" | "zoomX" | "zoomY">("pan");
  const hoverRef = useRef<{ mx: number; my: number } | null>(null);
  const offRef = useRef<{ src: Resp; canvas: HTMLCanvasElement } | null>(null);
  const rafRef = useRef(0);

  useEffect(() => {
    const saved = readChartPrefs(PREFS_KEY);
    /* eslint-disable react-hooks/set-state-in-effect -- localStorage читается только на клиенте */
    const savedExchange = prefString(saved.exchange, EXCHANGES);
    if (savedExchange) setExchange(savedExchange);
    const savedTf = prefString(saved.tf, TFS);
    if (savedTf) setTf(savedTf);
    if (typeof saved.symbol === "string") setSymbol(saved.symbol);
    setHydrated(true);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    writeChartPrefs(PREFS_KEY, { exchange, symbol, tf });
  }, [hydrated, exchange, symbol, tf]);

  useEffect(() => {
    (async () => {
      const res = await fetch("/api/liqmap/symbols");
      if (res.ok) {
        const d = await res.json();
        if (Array.isArray(d.symbols) && d.symbols.length) {
          setSymbols(d.symbols);
          // Сохранённой монеты может уже не быть в списке (биржа сняла пару) —
          // тогда откатываемся на первую доступную, иначе селектор пуст.
          setSymbol((prev) => (d.symbols.includes(prev) ? prev : d.symbols[0]));
        }
      }
    })();
  }, []);

  // Ignore a slow response from the previous exchange.
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    fetch(`/api/liqmap/favorites?exchange=${exchange}`, { signal })
      .then((res) => res.ok ? res.json() : null)
      .then((d) => {
        if (!signal.aborted) setFavorites(Array.isArray(d?.symbols) ? d.symbols : []);
      })
      .catch(() => {
        if (!signal.aborted) setFavorites([]);
      });
    return () => controller.abort();
  }, [exchange]);

  const toggleFavorite = useCallback(async (sym: string) => {
    const isFav = favorites.includes(sym);
    try {
      if (isFav) {
        await fetch("/api/liqmap/favorites", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ exchange, symbol: sym }),
        });
        setFavorites((prev) => prev.filter((s) => s !== sym));
      } else {
        await fetch("/api/liqmap/favorites", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ exchange, symbol: sym }),
        });
        setFavorites((prev) => [sym, ...prev]);
      }
    } catch {
      // silently ignore
    }
  }, [exchange, favorites]);

  const request = useCallback(async (signal: AbortSignal) => {
    const res = await fetch(`/api/liqmap?exchange=${exchange}&symbol=${symbol}&tf=${tf}`, { signal });
    const d = await res.json();
    if (signal.aborted) return;
    setServerError(res.ok ? null : d.error ?? "");
    if (!res.ok) {
      setData(null);
      return;
    }
    offRef.current = null;
    setData(d);
    viewRef.current = { x0: DEFAULT_X0, x1: 1, y0: d.heatmap.priceMin, y1: d.heatmap.priceMax };
  }, [exchange, symbol, tf]);
  const { loading, failed, reload } = useDashboardLoad(request, { enabled: hydrated });
  const error = loading || (!failed && serverError === null) ? null
    : failed ? t("auth.networkError")
    : serverError ? apiMessage(serverError, locale) : t("common.error");

  const PADL = 56;
  const PADR = 64;
  const PADB = 20;

  const draw = useCallback(() => {
    const cv = canvasRef.current;
    if (!cv || !data) return;
    const hm = data.heatmap;
    const v = viewRef.current;
    const dpr = window.devicePixelRatio || 1;
    const W = cv.clientWidth;
    const H = cv.clientHeight;
    cv.width = Math.round(W * dpr);
    cv.height = Math.round(H * dpr);
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = CHART_COLORS.bg;
    ctx.fillRect(0, 0, W, H);

    const plotX = PADL;
    const plotW = W - PADL - PADR;
    const plotH = H - PADB;
    const span = hm.priceMax - hm.priceMin || 1;
    const xspan = v.x1 - v.x0 || 1;
    const yspan = v.y1 - v.y0 || 1;
    const sx = (tfrac: number) => plotX + ((tfrac - v.x0) / xspan) * plotW;
    const sy = (p: number) => plotH - ((p - v.y0) / yspan) * plotH;

    // Clip everything that depends on zoom/pan (heatmap image, candles) to the
    // plot rect — otherwise at high zoom candle wicks/bodies (and the heatmap
    // image) can extend past the plot bounds, overlapping the axes or spilling
    // outside the canvas.
    ctx.save();
    ctx.beginPath();
    ctx.rect(plotX, 0, plotW, plotH);
    ctx.clip();

    // Heatmap via offscreen → smooth bilinear scaling of the visible window.
    if (!offRef.current || offRef.current.src !== data) {
      offRef.current = { src: data, canvas: buildOffscreen(hm) };
    }
    const off = offRef.current.canvas;
    const srcX = v.x0 * hm.cols;
    const srcW = xspan * hm.cols;
    const srcY = ((hm.priceMax - v.y1) / span) * hm.bins;
    const srcH = (yspan / span) * hm.bins;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(off, srcX, srcY, srcW, srcH, plotX, 0, plotW, plotH);
    ctx.restore();

    // Price gridlines + labels (right).
    ctx.font = "10px ui-sans-serif, system-ui";
    ctx.textAlign = "left";
    for (let i = 0; i <= 6; i++) {
      const price = v.y0 + (i / 6) * yspan;
      const y = plotH - (i / 6) * plotH;
      ctx.strokeStyle = CHART_COLORS.gridWeak;
      ctx.beginPath();
      ctx.moveTo(plotX, y);
      ctx.lineTo(plotX + plotW, y);
      ctx.stroke();
      ctx.fillStyle = CHART_COLORS.axisText;
      ctx.fillText(fmtP(price), plotX + plotW + 5, Math.min(plotH - 2, Math.max(9, y + 3)));
    }

    // X-axis time labels.
    ctx.textAlign = "center";
    ctx.fillStyle = CHART_COLORS.axisTextWeak;
    const n = hm.candles.length;
    ruler.current?.project({
      bars: hm.candles, width: W, height: H, left: plotX, right: plotX + plotW, top: 0, bottom: plotH,
      min: v.y0, max: v.y1, x: i => sx((i + 0.5) / n),
    });
    for (let i = 0; i <= 6; i++) {
      const tfrac = v.x0 + (i / 6) * xspan;
      const ci = Math.max(0, Math.min(n - 1, Math.floor(tfrac * n)));
      const x = sx(tfrac);
      if (x < plotX - 1 || x > plotX + plotW + 1) continue;
      const { d, mo, h, mi } = zonedParts(hm.candles[ci].t, timezone);
      const p = (z: number) => String(z).padStart(2, "0");
      ctx.fillText(`${p(d)}.${p(mo + 1)} ${p(h)}:${p(mi)}`, x, H - 6);
    }
    ctx.textAlign = "left";

    // Candlesticks — clipped to the plot rect so wicks don't bleed past the
    // axes when zoomed in vertically/horizontally.
    ctx.save();
    ctx.beginPath();
    ctx.rect(plotX, 0, plotW, plotH);
    ctx.clip();
    const cw = Math.max(1, (plotW / (xspan * n)) * 0.6);
    for (let i = 0; i < n; i++) {
      const tfc = (i + 0.5) / n;
      if (tfc < v.x0 - 0.02 || tfc > v.x1 + 0.02) continue;
      const cd = hm.candles[i];
      const x = sx(tfc);
      const up = cd.c >= cd.o;
      ctx.strokeStyle = up ? CHART_COLORS.up : CHART_COLORS.down;
      ctx.fillStyle = up ? CHART_COLORS.up : CHART_COLORS.down;
      ctx.beginPath();
      ctx.moveTo(x, sy(cd.h));
      ctx.lineTo(x, sy(cd.l));
      ctx.stroke();
      const yo = sy(cd.o);
      const yc = sy(cd.c);
      ctx.fillRect(x - cw / 2, Math.min(yo, yc), cw, Math.max(1, Math.abs(yc - yo)));
    }
    ctx.restore();

    // Current price line.
    const yp = sy(hm.price);
    if (yp >= 0 && yp <= plotH) {
      ctx.strokeStyle = CHART_COLORS.accent;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(plotX, yp);
      ctx.lineTo(plotX + plotW, yp);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = CHART_COLORS.accent;
      ctx.fillText(fmtP(hm.price), plotX + plotW + 5, Math.min(plotH - 2, Math.max(9, yp + 3)));
    }

    // Vertical colour scale (left).
    const barX = 10;
    const barW = 10;
    for (let yy = 0; yy < plotH; yy++) {
      const tt = 1 - yy / plotH;
      const [r, g, b] = rampRgb(tt);
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(barX, yy, barW, 1);
    }
    ctx.fillStyle = CHART_COLORS.axisText;
    ctx.textAlign = "left";
    ctx.fillText(fmtVal(hm.maxVal), barX + barW + 3, 9);
    ctx.fillText("0", barX + barW + 3, plotH - 2);

    // Инструмент слева вверху и водяной знак справа внизу — после данных,
    // но до курсора: см. drawChartWatermarks.
    drawChartWatermarks(ctx, symbol, { plotX, plotW, plotH, W, H });

    // Crosshair + info box.
    const hov = hoverRef.current;
    if (hov && hov.mx >= plotX && hov.mx <= plotX + plotW && hov.my <= plotH) {
      const tfh = v.x0 + ((hov.mx - plotX) / plotW) * xspan;
      const priceH = v.y0 + (1 - hov.my / plotH) * yspan;
      ctx.strokeStyle = CHART_COLORS.crosshair;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(hov.mx, 0);
      ctx.lineTo(hov.mx, plotH);
      ctx.moveTo(plotX, hov.my);
      ctx.lineTo(plotX + plotW, hov.my);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = CHART_COLORS.tooltipText;
      ctx.fillText(fmtP(priceH), plotX + plotW + 5, Math.min(plotH - 2, Math.max(9, hov.my + 3)));

      const ci = Math.max(0, Math.min(n - 1, Math.floor(tfh * n)));

      // Дата и время — плашкой на оси времени, как на карте ордеров и форексе.
      // Раньше они были первой строкой всплывающей подсказки: подсказка ходит
      // за курсором, и чтобы прочитать время, приходилось искать её глазами,
      // тогда как на оси метка всегда на одном месте.
      drawTimeCrosshairTag(
        ctx,
        fmtCrosshairLabel(hm.candles[ci].t, timezone, locale),
        hov.mx,
        { plotX, plotW, plotH, W, H },
      );

      const colIdx = Math.max(0, Math.min(hm.cols - 1, Math.floor(tfh * hm.cols)));
      const binIdx = Math.max(0, Math.min(hm.bins - 1, Math.floor(((priceH - hm.priceMin) / span) * hm.bins)));
      const val = hm.grid[colIdx]?.[binIdx] ?? 0;
      const rows: [string, string][] = [
        [t("liq.tipPrice"), fmtP(priceH)],
        [t("liq.tipLiq"), fmtVal(val)],
      ];
      const boxW = 188;
      const boxH = 10 + rows.length * 15;
      let bx = hov.mx + 14;
      let by = hov.my + 14;
      if (bx + boxW > plotX + plotW) bx = hov.mx - boxW - 14;
      if (by + boxH > plotH) by = plotH - boxH - 4;
      if (bx < plotX) bx = plotX + 4;
      if (by < 0) by = 4;
      ctx.fillStyle = CHART_COLORS.tooltipBg;
      ctx.strokeStyle = CHART_COLORS.tooltipBorder;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(bx, by, boxW, boxH, 7);
      ctx.fill();
      ctx.stroke();
      ctx.font = "11px ui-sans-serif, system-ui";
      for (let r = 0; r < rows.length; r++) {
        const yrow = by + 18 + r * 15;
        ctx.fillStyle = CHART_COLORS.axisText;
        ctx.textAlign = "left";
        ctx.fillText(rows[r][0], bx + 10, yrow);
        ctx.fillStyle = CHART_COLORS.tooltipText;
        ctx.textAlign = "right";
        ctx.fillText(rows[r][1], bx + boxW - 10, yrow);
        ctx.textAlign = "left";
      }
    }
  }, [data, t, timezone, locale, symbol]);

  const requestDraw = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(draw);
  }, [draw]);

  useEffect(() => {
    draw();
    window.addEventListener("resize", requestDraw);
    return () => window.removeEventListener("resize", requestDraw);
  }, [draw, requestDraw]);

  function clampX(v: View) {
    if (v.x1 - v.x0 < MIN_ZOOM_SPAN_FRAC) {
      const cx = (v.x0 + v.x1) / 2;
      v.x0 = cx - MIN_ZOOM_SPAN_FRAC / 2;
      v.x1 = cx + MIN_ZOOM_SPAN_FRAC / 2;
    }
    const sp = Math.min(1, v.x1 - v.x0);
    if (v.x1 - v.x0 >= 1) { v.x0 = 0; v.x1 = 1; return; }
    if (v.x0 < 0) { v.x1 = sp; v.x0 = 0; }
    if (v.x1 > 1) { v.x0 = 1 - sp; v.x1 = 1; }
  }
  function clampY(v: View, lo: number, hi: number) {
    const full = hi - lo;
    const minSpan = full * MIN_ZOOM_SPAN_FRAC;
    const maxSpan = full * MAX_Y_ZOOM_OUT_MULT;
    if (v.y1 - v.y0 < minSpan) {
      const cy = (v.y0 + v.y1) / 2;
      v.y0 = cy - minSpan / 2;
      v.y1 = cy + minSpan / 2;
    }
    // За пределами полного диапазона цены — сплющиваем дальше (до maxSpan),
    // не «примагничивая» жёстко к lo..hi, иначе Y упирался в потолок раньше X.
    if (v.y1 - v.y0 > maxSpan) {
      const cy = (v.y0 + v.y1) / 2;
      v.y0 = cy - maxSpan / 2;
      v.y1 = cy + maxSpan / 2;
    }
    // Если ширина после клампа как раз "докрутилась" до полного диапазона (или
    // maxSpan <= full, т.е. зумить за пределы вообще нельзя) — жёстко ставим
    // окно на lo..hi. Иначе центр окна может остаться смещённым от предыдущего
    // зума, и полоса данных прилипает к одному краю, а другой край — чёрный.
    if (v.y1 - v.y0 >= full && maxSpan <= full) { v.y0 = lo; v.y1 = hi; return; }
    if (v.y1 - v.y0 >= full) return;
    const sp = v.y1 - v.y0;
    if (v.y0 < lo) { v.y1 = lo + sp; v.y0 = lo; }
    if (v.y1 > hi) { v.y0 = hi - sp; v.y1 = hi; }
  }

  function plotMetrics() {
    const rect = canvasRef.current!.getBoundingClientRect();
    return { rect, plotX: PADL, plotW: rect.width - PADL - PADR, plotH: rect.height - PADB };
  }

  function onWheel(e: React.WheelEvent) {
    if (!data) return;
    e.preventDefault();
    const { rect, plotX, plotW, plotH } = plotMetrics();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const v = viewRef.current;
    const tf0 = v.x0 + (Math.max(0, Math.min(plotW, mx - plotX)) / plotW) * (v.x1 - v.x0);
    const price = v.y0 + (1 - Math.max(0, Math.min(plotH, my)) / plotH) * (v.y1 - v.y0);
    const f = e.deltaY < 0 ? 1 / 1.15 : 1.15;
    // Колесо над графиком — только время, над шкалой цены — только цена.
    if (mx >= plotX + plotW) {
      v.y0 = price - (price - v.y0) * f;
      v.y1 = price + (v.y1 - price) * f;
    } else {
      v.x0 = tf0 - (tf0 - v.x0) * f;
      v.x1 = tf0 + (v.x1 - tf0) * f;
    }
    clampX(v);
    clampY(v, data.heatmap.priceMin, data.heatmap.priceMax);
    requestDraw();
  }

  // Which axis (if any) a pointer at (mx,my) is over — drives the drag mode and
  // the cursor. Right gutter = price axis, bottom strip = time axis.
  function axisAt(mx: number, my: number, plotW: number, plotH: number): "pan" | "zoomX" | "zoomY" {
    if (mx >= PADL + plotW) return "zoomY"; // right price axis
    if (my >= plotH - 8) return "zoomX"; // bottom time axis (slightly enlarged hit zone)
    return "pan";
  }

  function onPointerDown(e: React.PointerEvent) {
    const { rect, plotW, plotH } = plotMetrics();
    dragModeRef.current = axisAt(e.clientX - rect.left, e.clientY - rect.top, plotW, plotH);
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = { x: e.clientX, y: e.clientY };
  }
  function onPointerMove(e: React.PointerEvent) {
    if (!data) return;
    const { rect, plotW, plotH } = plotMetrics();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    hoverRef.current = { mx, my };
    if (dragRef.current) {
      const v = viewRef.current;
      const dx = e.clientX - dragRef.current.x;
      const dy = e.clientY - dragRef.current.y;
      const mode = dragModeRef.current;
      if (mode === "zoomY") {
        // Price axis: drag up → zoom in (taller), down → zoom out. Anchor at center.
        const f = Math.exp(dy * 0.006);
        const cy = (v.y0 + v.y1) / 2;
        v.y0 = cy - (cy - v.y0) * f;
        v.y1 = cy + (v.y1 - cy) * f;
        clampY(v, data.heatmap.priceMin, data.heatmap.priceMax);
      } else if (mode === "zoomX") {
        // Time axis: drag right → zoom in (wider), left → zoom out. Anchor at center.
        const f = Math.exp(-dx * 0.006);
        const cx = (v.x0 + v.x1) / 2;
        v.x0 = cx - (cx - v.x0) * f;
        v.x1 = cx + (v.x1 - cx) * f;
        clampX(v);
      } else {
        const dtf = (dx / plotW) * (v.x1 - v.x0);
        const dp = (dy / plotH) * (v.y1 - v.y0);
        v.x0 -= dtf; v.x1 -= dtf;
        v.y0 += dp; v.y1 += dp;
        clampX(v);
        clampY(v, data.heatmap.priceMin, data.heatmap.priceMax);
      }
      dragRef.current = { x: e.clientX, y: e.clientY };
    } else {
      const cv = canvasRef.current;
      if (cv) {
        const m = axisAt(mx, my, plotW, plotH);
        cv.style.cursor = m === "zoomY" ? "ns-resize" : m === "zoomX" ? "ew-resize" : "crosshair";
      }
    }
    requestDraw();
  }
  function onPointerUp() {
    dragRef.current = null;
  }
  function onPointerLeave() {
    dragRef.current = null;
    hoverRef.current = null;
    requestDraw();
  }
  function resetView() {
    if (!data) return;
    viewRef.current = { x0: DEFAULT_X0, x1: 1, y0: data.heatmap.priceMin, y1: data.heatmap.priceMax };
    requestDraw();
  }

  if (featureBlocked) {
    return (
      <div className="p-6 md:p-8 max-w-2xl">
        <div className="card p-6 flex items-start gap-3 border-loss/30">
          <ShieldAlert size={24} className="text-loss shrink-0 mt-0.5" />
          <div>
            <div className="font-medium text-fg">{locale === "ru" ? "Доступ запрещён" : "Access denied"}</div>
            <p className="mt-1 text-sm text-muted">
              {apiMessage("Раздел «Карта ликвидаций» временно отключён администратором.", locale)}
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="px-6 py-5 h-screen flex flex-col">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-xl font-semibold flex items-center gap-2">
          <Flame size={20} className="text-accent" />
          {t("liq.title")}
        </h1>
        <div className="flex items-center gap-2">
          <button
            onClick={resetView}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg input-base text-sm hover:border-border-strong"
            title={t("liq.reset")}
          >
            <Maximize2 size={14} /> {t("liq.reset")}
          </button>
          <button
            onClick={() => reload()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg input-base text-sm hover:border-border-strong disabled:opacity-50"
          >
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
            {t("liq.refresh")}
          </button>
        </div>
      </div>
      <p className="text-sm text-muted mt-1 mb-4">{t("liq.subtitle")}</p>

      <div className="flex flex-wrap items-center gap-2 mb-4">
        <Select
          value={exchange}
          onChange={(e) => setExchange(e.target.value)}
          className="input-base text-sm rounded-lg px-3 py-1.5 cursor-pointer hover:border-border-strong"
        >
          {EXCHANGES.map((e) => (
            <option key={e} value={e}>
              {e.charAt(0).toUpperCase() + e.slice(1)}
            </option>
          ))}
        </Select>
        <SearchSelect
          value={symbol}
          options={symbols}
          allLabel={symbol}
          hideAll
          placeholder={t("trades.searchSymbol")}
          onChange={(v) => setSymbol(v)}
          favorites={favorites}
          onToggleFavorite={toggleFavorite}
          emptyText={t("liq.favEmpty")}
          favAddLabel={t("liq.favAdd")}
          favRemoveLabel={t("liq.favRemove")}
        />
        <Select
          value={tf}
          onChange={(e) => setTf(e.target.value)}
          className="input-base text-sm rounded-lg px-3 py-1.5 cursor-pointer hover:border-border-strong"
        >
          {TFS.map((f) => (
            <option key={f} value={f}>
              {t(`liq.tf.${f}`)}
            </option>
          ))}
        </Select>
      </div>

      {error ? (
        <div className="card p-10 text-center text-loss">{error}</div>
      ) : (
        <div
          ref={fsRef}
          className={clsx(
            "relative flex-1 min-h-0 overflow-hidden border border-border",
            fsActive ? "fixed inset-0 z-50 rounded-none" : "rounded-xl",
          )}
          style={{ background: CHART_COLORS.bg }}
        >
          <FullscreenButton
            active={fsActive}
            onToggle={fsToggle}
            className="absolute top-1 right-1 z-10"
          />
          {/* Таймфреймы поверх canvas — только в фуллскрине: селект живёт в
              шапке страницы, а её в полноэкранном режиме не видно. Панели
              рисования тут нет, поэтому обёртку колонки задаём сами; сами
              кнопки общие с картой ордеров (см. TimeframeRail). */}
          {fsActive && (
            <div
              className="absolute z-10 flex flex-col gap-0.5 py-1.5 px-0.5 rounded bg-bg/80 backdrop-blur-sm border border-border/40 overflow-y-auto"
              // Слева не у самого края: в поле шириной PADL рисуется цветовая
              // шкала с подписями, и колонка легла бы прямо на неё. Сверху — под
              // подписью инструмента, которую рисует drawChartWatermarks в том
              // же углу (на других графиках она левее, там панель рисования
              // стоит вне области графика).
              style={{ left: PADL + 4, top: 30, maxHeight: "calc(100% - 2.5rem)" }}
            >
              <TimeframeRail
                items={TFS.map((f) => ({ value: f, label: t(`liq.tf.${f}`) }))}
                active={tf}
                onSelect={setTf}
                title={(label) => `${t("liq.tfTitle")} ${label}`}
              />
            </div>
          )}
          <canvas
            ref={canvasRef}
            className="w-full h-full block touch-none cursor-crosshair"
            onWheel={onWheel}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerLeave={onPointerLeave}
          />
          <ChartRuler key={symbol + exchange + tf} ref={ruler} target={canvasRef} locale={locale} onStart={onPointerLeave} />
          {loading && (
            <div className="absolute inset-0 flex items-center justify-center text-sm text-faint bg-black/30">
              {t("common.loading")}
            </div>
          )}
        </div>
      )}

      <div className="flex items-center gap-3 mt-3 text-xs text-faint shrink-0">
        <span>{t("liq.zoomHint")}</span>
        <span className="ml-auto">{t("liq.disclaimer")}</span>
      </div>
    </div>
  );
}
