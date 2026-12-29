"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChartNoAxesCombined,
  ChevronLeft,
  ChevronRight,
  ChevronsRight,
  Minus,
  Plus,
  RotateCcw,
  PanelBottom,
  Maximize,
  Minimize,
  Settings2,
  X,
} from "lucide-react";
import {
  MINUTE,
  SYMBOLS,
  BANDS,
  INTERVALS,
  MINUTES,
  mergeDepth,
  WINDOW,
  type Interval,
  type SymbolName,
  type Venue,
} from "@/lib/depth";
import {
  atTick,
  initial,
  minSpan,
  maxSpan,
  scaleTime,
  sliceWindow,
  type TimeView,
  type PriceRange,
} from "./viewport";
import { prefString, readChartPrefs, writeChartPrefs } from "@/lib/chartPrefs";
import { fmtDateTime } from "@/lib/format";
import { useI18n } from "@/lib/i18n/provider";
import { useMarketFeed } from "../useMarketFeed";
import { DepthChart, type Cursor } from "./DepthChart";
import { copy } from "./copy";
import { defaults, modes, type Settings } from "./renderDepth";
import s from "./depth.module.css";

const key = "orderflow.depth.v1";
const markets = ["both", "futures", "spot"] as const;
type Market = (typeof markets)[number];
function loadPrefs() {
  const p = readChartPrefs(key);
  const url = new URLSearchParams(location.search);
  const symbol = prefString(url.get("symbol"), SYMBOLS) ?? prefString(p.symbol, SYMBOLS) ?? "BTCUSDT";
  const interval = prefString(url.get("interval"), INTERVALS) ?? prefString(p.interval, INTERVALS) ?? "1h";
  const colors = p.colors,
    bands = p.bands;
  return {
    symbol,
    interval,
    market: prefString(url.get("market"), markets) ?? prefString(p.market, markets) ?? "both",
    settings: {
      mode: prefString(p.mode, modes) ?? defaults.mode,
      profile: p.profile !== false,
      indicators: p.indicators !== false,
      cumulative: p.cumulative === true,
      visible: p.visible !== false,
      threshold: typeof p.threshold === "number" && p.threshold >= 1 && p.threshold <= 6 ? p.threshold : 3,
      opacity: typeof p.opacity === "number" && p.opacity >= 10 && p.opacity <= 100 ? p.opacity : 85,
      colors: defaults.colors.map((c, i) =>
        Array.isArray(colors) && /^#[0-9a-f]{6}$/i.test(colors[i]) ? colors[i] : c,
      ),
      bands: defaults.bands.map((_, i) => !Array.isArray(bands) || bands[i] !== false),
    },
  };
}

type Controls = { settings: Settings; change: (patch: Partial<Settings>) => void };
function Options({ settings, change, close }: Controls & { close: () => void }) {
  const { locale } = useI18n(),
    l = copy[locale];
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const back = document.activeElement;
    panel.current?.focus();
    function keydown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
      }
      if (e.key === "Tab" && panel.current) {
        const controls = panel.current.querySelectorAll<HTMLElement>("button,input");
        const first = controls[0],
          last = controls[controls.length - 1];
        if (e.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) {
          e.preventDefault();
          last.focus();
        }
        if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    }
    window.addEventListener("keydown", keydown);
    return () => {
      window.removeEventListener("keydown", keydown);
      if (back instanceof HTMLElement) back.focus();
    };
  }, [close]);
  return (
    <div
      className={s.cover}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div role="dialog" aria-modal aria-label={l.settings} ref={panel} tabIndex={-1} className={s.dialog}>
        <div className={s.head}>
          <strong>{l.settings} · Z-score</strong>
          <button className={s.push} aria-label={l.close} onClick={close}>
            <X size={18} />
          </button>
        </div>
        <label>
          {l.layers}
          <input
            type="checkbox"
            checked={settings.visible}
            onChange={(e) => change({ visible: e.target.checked })}
          />
        </label>
        <label>
          {l.threshold}
          <input
            aria-label={l.threshold}
            type="range"
            min="1"
            max="6"
            step=".25"
            value={settings.threshold}
            onChange={(e) => change({ threshold: +e.target.value })}
          />
          <b>{settings.threshold}</b>
        </label>
        <label>
          {l.opacity}
          <input
            type="range"
            min="10"
            max="100"
            step="5"
            value={settings.opacity}
            onChange={(e) => change({ opacity: +e.target.value })}
          />
          <b>{settings.opacity}%</b>
        </label>
        <label>
          {l.profile}
          <input
            type="checkbox"
            checked={settings.profile}
            onChange={(e) => change({ profile: e.target.checked })}
          />
        </label>
        <p>{l.bands}</p>
        <div className={s.row}>
          {BANDS.map((edge, k) => (
            <button
              key={k}
              aria-pressed={settings.bands[k]}
              onClick={() => change({ bands: settings.bands.map((on, i) => (k === i ? !on : on)) })}
            >
              {BANDS[k - 1] ?? 0}–{edge}
            </button>
          ))}
        </div>
        <div className={s.palette}>
          {l.colors.map((name, i) => (
            <label key={name}>
              <input
                type="color"
                value={settings.colors[i]}
                onChange={(e) =>
                  change({ colors: settings.colors.map((c, j) => (i === j ? e.target.value : c)) })
                }
              />
              {name}
            </label>
          ))}
        </div>
        <p>{l.desc}</p>
        <p>{l.partialInfo}</p>
        <p>{l.info}</p>
        <button onClick={() => change(defaults)}>{l.reset}</button>
      </div>
    </div>
  );
}

function Comparison({
  symbol,
  interval,
  market,
  selectMarket,
  settings,
  change,
  configure,
}: Controls & {
  symbol: SymbolName;
  interval: Interval;
  market: Market;
  selectMarket: (market: Market) => void;
  configure: () => void;
}) {
  const { t, locale, timezone } = useI18n(),
    l = copy[locale];
  const { data, error } = useMarketFeed(
    "/api/orderflow/depth?symbol=" + symbol + "&interval=" + interval,
    mergeDepth,
  );
  const [cursor, hover] = useState<Cursor | null>(null);
  const [position, setPosition] = useState({ view: initial, tick: 0 });
  const [prices, setPrices] = useState<Partial<Record<Venue, PriceRange>>>({});
  const tick = Math.floor((data?.minute ?? 0) / (MINUTES[interval] * MINUTE));
  const time = useMemo(() => atTick(position.view, tick - position.tick), [position, tick]);
  function navigate(update: (prev: TimeView) => TimeView) {
    hover(null);
    setPosition((prev) => {
      const view = update(atTick(prev.view, tick - prev.tick));
      if (prev.tick === tick && view.start === prev.view.start && view.span === prev.view.span) return prev;
      return { view, tick };
    });
  }
  function reset() {
    navigate(() => initial);
    setPrices({});
  }
  const slice = useMemo(() => sliceWindow(time), [time]);
  const panels = useMemo(
    () =>
      data?.panels
        .filter((p) => market === "both" || p.exchange === "binance-" + market)
        .map((panel) => ({
          ...panel,
          bars: panel.bars.slice(slice.from, slice.to),
        })),
    [data, slice, market],
  );
  if (!data || !panels)
    return (
      <div className={s.message} role={error ? "alert" : "status"}>
        {error ? (error === "of.feed.denied" ? l.denied : t(error)) : l.loading}
      </div>
    );
  return (
    <>
      <div className={s.panels + " " + (market === "both" ? "" : s.solo)}>
        {panels.map((panel) => (
          <DepthChart
            key={panel.exchange}
            {...{
              panel,
              frame: data,
              cursor,
              hover,
              settings,
              change,
              configure,
              time,
              slice,
              navigate,
              reset,
            }}
            solo={market !== "both"}
            toggleSolo={() => {
              hover(null);
              selectMarket(
                market !== "both" ? "both" : panel.exchange === "binance-spot" ? "spot" : "futures",
              );
            }}
            price={prices[panel.exchange]}
            setPrice={(fn) => {
              hover(null);
              setPrices((prev) => ({ ...prev, [panel.exchange]: fn(prev[panel.exchange]) }));
            }}
          />
        ))}
      </div>
      <footer className={s.foot}>
        <div className={s.row} role="group" aria-label={l.zoom} title={l.gestures}>
          <button
            title={l.zoomOut}
            aria-label={l.zoomOut}
            disabled={time.span >= maxSpan}
            onClick={() => navigate((v) => scaleTime(v, 1.25, 0.5))}
          >
            <Minus size={14} />
          </button>
          <button
            title={l.zoomIn}
            aria-label={l.zoomIn}
            disabled={time.span <= minSpan}
            onClick={() => navigate((v) => scaleTime(v, 0.8, 0.5))}
          >
            <Plus size={14} />
          </button>
          <button
            aria-label={l.previous}
            disabled={time.start <= 0}
            onClick={() => navigate((v) => ({ ...v, start: Math.max(0, v.start - v.span / 2) }))}
          >
            <ChevronLeft size={14} />
          </button>
          {[30, 60, 120].map((n) => (
            <button
              key={n}
              aria-pressed={time.span === n}
              onClick={() =>
                navigate((v) => ({ span: n, start: Math.max(0, Math.min(WINDOW, v.start + v.span) - n) }))
              }
            >
              {n}
            </button>
          ))}
          <button
            aria-label={l.next}
            disabled={time.start + time.span >= WINDOW}
            onClick={() =>
              navigate((v) => ({ ...v, start: Math.min(WINDOW - v.span, v.start + v.span / 2) }))
            }
          >
            <ChevronRight size={14} />
          </button>
          <button
            title={l.latest}
            aria-label={l.latest}
            onClick={() => navigate((v) => ({ ...v, start: WINDOW - v.span }))}
          >
            <ChevronsRight size={15} />
          </button>
          <button title={l.resetView} aria-label={l.resetView} onClick={reset}>
            <RotateCcw size={14} />
          </button>
          <span className={s.wide}>
            {l.bar} {slice.to - slice.from}
          </span>
        </div>
        <span className={s.hint} title={l.gestures}>
          {l.hint}
        </span>
        {interval === "1m" && <span>{l.sampled}</span>}
        <span className={s.push}>
          {l.live} {fmtDateTime(data.minute + MINUTE)} ·{" "}
          {timezone === "auto" ? Intl.DateTimeFormat().resolvedOptions().timeZone : timezone}
        </span>
      </footer>
    </>
  );
}

export default function DepthPage() {
  const { t, locale } = useI18n(),
    l = copy[locale];
  const [state, set] = useState<ReturnType<typeof loadPrefs> | null>(null);
  const [options, toggle] = useState(false),
    [full, expand] = useState(false);
  useEffect(() => {
    const restore = () => set(loadPrefs());
    restore();
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);
  useEffect(() => {
    if (!full || options) return;
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") expand(false);
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [full, options]);
  const close = useCallback(() => toggle(false), []);
  if (!state)
    return (
      <div role="status" className={s.message}>
        {l.loading}
      </div>
    );
  const { symbol, interval, settings, market } = state;
  function update(patch: Partial<NonNullable<typeof state>>) {
    const next = { ...state!, ...patch };
    set(next);
    writeChartPrefs(key, {
      symbol: next.symbol,
      interval: next.interval,
      market: next.market,
      ...next.settings,
    });
    if (patch.symbol || patch.interval || patch.market) {
      const url = new URL(location.href);
      url.searchParams.set("symbol", next.symbol);
      url.searchParams.set("interval", next.interval);
      url.searchParams.set("market", next.market);
      history.replaceState(history.state, "", url);
    }
  }
  const change = (patch: Partial<Settings>) => update({ settings: { ...settings, ...patch } });
  return (
    <div className={s.root + " " + (full ? s.full : "")}>
      <div className={s.toolbar}>
        <h1>
          <ChartNoAxesCombined size={17} />
          {t("nav.depth")}
        </h1>
        <div className={s.group}>
          {SYMBOLS.map((name) => (
            <button key={name} aria-pressed={name === symbol} onClick={() => update({ symbol: name })}>
              {name.slice(0, 3)}
            </button>
          ))}
        </div>
        <div className={s.group}>
          {INTERVALS.map((tf) => (
            <button key={tf} aria-pressed={tf === interval} onClick={() => update({ interval: tf })}>
              {tf}
            </button>
          ))}
        </div>
        <div className={s.group} role="group" aria-label={l.markets}>
          {markets.map((m) => (
            <button key={m} aria-pressed={market === m} onClick={() => update({ market: m })}>
              {l[m].charAt(0).toUpperCase() + l[m].slice(1)}
            </button>
          ))}
        </div>
        <div className={s.key} title={l.partialInfo}>
          {l.colors.map((name, i) => (
            <span key={name}>
              <i style={{ background: settings.colors[i] }} />
              {name}
            </span>
          ))}
        </div>
        <div className={s.actions}>
          <button
            title={settings.indicators ? l.hideIndicators : l.showIndicators}
            aria-label={settings.indicators ? l.hideIndicators : l.showIndicators}
            onClick={() => change({ indicators: !settings.indicators })}
          >
            <PanelBottom size={16} />
          </button>
          <button title={l.settings} aria-label={l.settings} onClick={() => toggle(true)}>
            <Settings2 size={17} />
          </button>
          <button
            title={full ? l.collapse : l.expand}
            aria-label={full ? l.collapse : l.expand}
            onClick={() => expand(!full)}
          >
            {full ? <Minimize size={16} /> : <Maximize size={16} />}
          </button>
        </div>
      </div>
      <Comparison
        key={symbol + interval}
        {...{ symbol, interval, settings, change, market }}
        selectMarket={(market) => update({ market })}
        configure={() => toggle(true)}
      />
      {options && <Options settings={settings} change={change} close={close} />}
    </div>
  );
}
