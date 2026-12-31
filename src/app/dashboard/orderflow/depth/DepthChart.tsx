"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { ChartRuler } from "@/components/ChartRuler";
import { Eye, EyeOff, SlidersHorizontal, Maximize2, Minimize2 } from "lucide-react";
import { useChartGestures, type Navigation } from "./useChartGestures";
import { scaleTime, type sliceWindow } from "./viewport";
import { MIN_SAMPLES, BANDS, INNER_BANDS, type Panel, type DepthFrame } from "@/lib/depth";
import { fmtDateTime } from "@/lib/format";
import { useI18n } from "@/lib/i18n/provider";
import { copy } from "./copy";
import DepthCoverage from "./DepthCoverage";
import { ask, bid, chartModel, down, modes, paint, short, up, type Settings } from "./renderDepth";
import s from "./depth.module.css";

export type Cursor = { i: number; venue: string; y: number; fraction?: number };
type Props = Navigation & {
  slice: ReturnType<typeof sliceWindow>;
  solo: boolean;
  toggleSolo: () => void;
  panel: Panel;
  frame: DepthFrame;
  settings: Settings;
  change: (patch: Partial<Settings>) => void;
  cursor: Cursor | null;
  hover: (c: Cursor | null) => void;
  configure: () => void;
};
export function DepthChart({
  panel,
  frame,
  settings,
  change,
  cursor,
  hover,
  configure,
  slice,
  solo,
  toggleSolo,
  ...navigation
}: Props) {
  const { locale, timezone } = useI18n(),
    l = copy[locale];
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, resize] = useState({ w: 0, h: 0, dpr: 1 });
  useEffect(() => {
    const el = canvas.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      resize({ w: Math.round(width), h: Math.round(height), dpr: Math.min(2, window.devicePixelRatio || 1) });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const { price, setPrice, navigate, reset } = navigation;
  const { tapeEnabled, imbalanceEnabled } = frame;
  const model = useMemo(
    () =>
      chartModel(panel, settings, size.w || 600, size.h || 700, slice, price, {
        tapeEnabled,
        imbalanceEnabled,
      }),
    [panel, settings, size, slice, price, tapeEnabled, imbalanceEnabled],
  );
  useEffect(() => {
    if (!canvas.current || !size.w || !size.h) return;
    const ctx = canvas.current.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(size.dpr, 0, 0, size.dpr, 0, 0);
    paint(ctx, model, timezone);
  }, [size, model, timezone, locale]);
  const { g, bars, flows, curves, regions } = model;
  const i = cursor && cursor.i < bars.length ? cursor.i : bars.length - 1;
  const b = bars[i],
    last = bars[bars.length - 1];
  const futures = panel.exchange === "binance-futures";
  const name = frame.symbol + " · Binance " + (futures ? l.futures : l.spot) + " · " + frame.interval;
  const active = cursor?.venue === panel.exchange;
  const available = last.levels !== null;
  const partial = available && last.mask !== 16383;
  const selected = regions[i];
  const amount = flows[i];
  const gestures = useChartGestures(model, navigation, (p) => {
    const idx = p && g.index(p.x);
    hover(
      !p || idx === null || p.y >= g.bottom
        ? null
        : { i: idx, venue: panel.exchange, y: p.y, fraction: (p.x - g.left) / (g.right - g.left) },
    );
  });
  const crossX = cursor?.fraction === undefined ? g.x(i) : g.left + cursor.fraction * (g.right - g.left);
  const focusLabel = solo ? l.restore : l.solo + " · " + name;
  return (
    <section className={s.panel} aria-label={name}>
      <header
        className={s.head}
        onDoubleClick={(e) => {
          if (!(e.target as Element).closest("button")) toggleSolo();
        }}
      >
        <span className={s.num}>{futures ? "1" : "2"}</span>
        <strong>{frame.symbol}</strong>
        <span>Binance {futures ? l.futures : l.spot}</span>
        <b>{frame.interval}</b>
        <button
          title={l.profile}
          aria-pressed={settings.profile}
          onClick={() => change({ profile: !settings.profile })}
        >
          {l.profileShort}
        </button>
        <button
          className={s.push}
          title={l.settings}
          aria-label={l.settings + " · " + name}
          onClick={configure}
        >
          <SlidersHorizontal size={14} />
        </button>
        <button title={focusLabel} aria-label={focusLabel} onClick={toggleSolo}>
          {solo ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
        </button>
      </header>
      <div
        className={s.plot + " " + (settings.indicators ? "" : s.priceOnly)}
        {...gestures}
        aria-label={l.gestures}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget || e.ctrlKey || e.metaKey || e.altKey) return;
          if (e.key === "Escape") hover(null);
          if (["+", "=", "-", "0", "Home"].includes(e.key)) {
            e.preventDefault();
            if (e.key === "0" || e.key === "Home") reset();
            else navigate((v) => scaleTime(v, e.key === "-" ? 1.25 : 0.8, cursor?.fraction ?? 0.5));
          }
          if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
            e.preventDefault();
            hover({
              i: Math.min(bars.length - 1, Math.max(0, i + (e.key === "ArrowLeft" ? -1 : 1))),
              venue: panel.exchange,
              y: g.price,
            });
          }
        }}
        onBlur={() => hover(null)}
        tabIndex={0}
      >
        <canvas
          ref={canvas}
          width={Math.round(size.w * size.dpr)}
          height={Math.round(size.h * size.dpr)}
          role="img"
          aria-label={name}
        />
        {model.hasPrices && <ChartRuler key={name} target={gestures.ref} locale={locale} onStart={() => hover(null)}
          plot={{
            bars, width: g.w, height: g.h, left: g.left, right: g.right, top: model.y(model.max),
            bottom: model.y(model.min), min: model.min, max: model.max, x: g.x,
          }}/>}
        <div className={s.priceAxis} style={{ left: g.right, height: g.price }} aria-hidden="true" />
        <div className={s.timeAxis} aria-hidden="true" />
        {settings.indicators && <div className={s.strips} style={{ top: g.price }} aria-hidden="true" />}
        {price && (
          <button
            className={s.auto}
            style={{ top: g.price - 29 }}
            title={l.autoPrice}
            aria-label={l.autoPrice}
            onClick={() => setPrice(() => undefined)}
          >
            A
          </button>
        )}
        <div className={s.legend} style={{ left: g.left + 6 }}>
          <div className={s.line}>
            <strong>Z-score</strong>
            <span>
              {l.thresholdShort} |z| ≥ {settings.threshold}
            </span>
            <button
              title={settings.visible ? l.hide : l.show}
              aria-label={settings.visible ? l.hide : l.show}
              onClick={() => change({ visible: !settings.visible })}
            >
              {settings.visible ? <Eye size={14} /> : <EyeOff size={14} />}
            </button>
          </div>
          {!cursor && settings.visible && panel.coverage && (
            <DepthCoverage coverage={panel.coverage} locale={locale} className={s.line} />
          )}
          {!cursor && (
            <div className={s.line}>
              {!available ? (
                <span className={s.amber}>{l.missing}</span>
              ) : (
                <>
                  {last.history < MIN_SAMPLES && (
                    <span title={l.desc}>
                      {l.warm} · {last.history}/{MIN_SAMPLES}
                    </span>
                  )}
                  {partial && (
                    <span title={l.partialInfo} className={s.amber}>
                      ≈ {l.partial}
                    </span>
                  )}
                  {last.history >= MIN_SAMPLES && !partial && (
                    <span>
                      {l.layers} · {regions.reduce((n, z) => n + z.length, 0)}
                    </span>
                  )}
                </>
              )}
            </div>
          )}
        </div>
        {!model.hasPrices && <div className={s.empty}>{l.empty}</div>}
        {settings.indicators && (
          <>
            {g.heat > g.flow && (
              <div className={s.caption} style={{ top: g.flow + 2 }}>
                {modes.map((mode) => (
                  <button
                    key={mode}
                    title={l[mode]}
                    aria-label={l[mode]}
                    aria-pressed={settings.mode === mode}
                    onClick={() => change({ mode })}
                  >
                    <span className={s.long}>{l[mode]}</span>
                    <span className={s.compact}>
                      {mode === "tradeDelta" ? "Δ " + l.trades : mode === "delta" ? "Δ " + l.volume : l[mode]}
                    </span>
                  </button>
                ))}
                <label title={l.cumulative}>
                  <input
                    type="checkbox"
                    checked={settings.cumulative}
                    aria-label={l.cumulative}
                    onChange={(e) => change({ cumulative: e.target.checked })}
                  />
                  <span className={s.wide}>{l.cumulative}</span>
                </label>
                <b style={{ color: (amount ?? 0) >= 0 ? up : down }}>
                  {short(amount)}
                  {settings.mode === "trades" || settings.mode === "tradeDelta"
                    ? ""
                    : " " + frame.symbol.slice(0, 3)}
                </b>
              </div>
            )}
            {g.one > g.heat && (
              <div className={s.caption} style={{ top: g.heat + 2 }} title={l.map}>
                Imbalance Heatmap <span className={s.muted}>0.1–8%</span>
                <span className={s.scale} />
                <span className={s.wide}>±50%</span>
              </div>
            )}
            {curves.map((curve, j) => (
              <div key={j} className={s.caption} style={{ top: (j ? g.eight : g.one) + 2 }}>
                {l.depth} {j ? 8 : 1}% · USDT
                {curve[i].map(({ value, partial }, side) => (
                  <span key={side} title={partial ? l.partialInfo : undefined}>
                    <i style={{ background: side ? ask : bid }} />
                    {side ? l.ask : l.bid}{" "}
                    <b>
                      {partial && value !== null ? "≈" : ""}
                      {short(value)}
                    </b>
                  </span>
                ))}
              </div>
            ))}
          </>
        )}
        {cursor && (
          <div className={s.overlay}>
            <div className={s.vertical} style={{ left: crossX }} />
            {active && cursor.y > 0 && cursor.y < g.price && model.hasPrices && (
              <>
                <div className={s.horizontal} style={{ top: cursor.y }} />
                <b className={s.tag} style={{ top: cursor.y }}>
                  {model.priceAt(cursor.y).toFixed(2)}
                </b>
              </>
            )}
            <time style={{ left: Math.max(68, Math.min(g.w - 68, crossX)) }}>{fmtDateTime(b.t)}</time>
            <div
              className={s.tip}
              style={g.x(i) > g.w / 2 ? { left: g.left + 5 } : { right: g.w - g.right + 6 }}
            >
              <strong>
                {fmtDateTime(b.t)} · {frame.interval}
              </strong>
              {b.price && (
                <div>
                  O {b.price[0].toFixed(2)} · H {b.price[1].toFixed(2)}
                  <br />L {b.price[2].toFixed(2)} · C {b.price[3].toFixed(2)}
                </div>
              )}
              {selected.slice(0, 3).map((z) => (
                <div key={z.band} style={{ color: z.color }}>
                  {z.band < 7 ? l.bid : l.ask} · {(b.inner?.[z.band] ? INNER_BANDS : BANDS)[z.band % 7]}% · Z {z.z.toFixed(2)}
                </div>
              ))}
              <div className={s.matrix}>
                <span>%</span>
                <span>{l.bid} $</span>
                <span>{l.ask} $</span>
              </div>
              {b.levels ? (
                BANDS.map((edge, k) => (
                  <div key={edge} className={s.matrix}>
                    <span>{edge}</span>
                    {[k, k + 7].map((n) => {
                      const v = b.levels![n];
                      const z = b.z?.[n];
                      return (
                        <span key={n} style={{ color: n < 7 ? bid : ask }}>
                          {v < 0 ? "—" : (b.mask & (1 << n) ? "" : "≈") + short(v)}
                          {z != null && <small> {z.toFixed(1)}σ</small>}
                        </span>
                      );
                    })}
                  </div>
                ))
              ) : (
                <div>{l.missing}</div>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
