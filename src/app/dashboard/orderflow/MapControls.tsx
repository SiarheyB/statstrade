import { useImperativeHandle, useState, type Ref, type ReactNode } from "react";
import type { makeStudy } from "./renderMap";
import { ChevronDown } from "lucide-react";
import { useI18n } from "@/lib/i18n/provider";
import { useTheme } from "@/components/ThemeProvider";
import { BANDS } from "@/lib/depth";
import { formatThreshold, mapCopy } from "./mapCopy";
import { mapPrefs, zoneColors, type Indicator, type MapPrefs } from "./mapModel";
import styles from "./map.module.css";

type Common = {
  prefs: MapPrefs;
  change: (patch: Partial<MapPrefs>) => void;
};

function Slider({
  name,
  value,
  set,
  kind = "liquidity",
  hint,
}: {
  name: string;
  value: number;
  set: (n: number) => void;
  kind?: "liquidity" | "threshold" | "opacity";
  hint: string;
}) {
  const { locale } = useI18n();
  const threshold = kind === "threshold";
  return (
    <label title={hint} data-zone={kind !== "liquidity" || undefined}>
      <span>
        {name}{" "}
        <b>
          {threshold ? formatThreshold(value, locale) : value.toLocaleString(locale)}
          {threshold ? "σ" : "%"}
        </b>
      </span>
      <input
        type="range"
        min={threshold ? 1 : 0}
        max={threshold ? 6 : 100}
        step={threshold ? 0.25 : 1}
        value={value}
        aria-label={name}
        onChange={(e) => set(e.target.valueAsNumber)}
      />
    </label>
  );
}

export function MapControls({
  prefs,
  change,
  depthAllowed,
  supported,
  supportsObserved,
  market,
  layers: options,
  minPct,
  brightness,
  setMinPct,
  setBrightness,
}: Common & {
  depthAllowed: boolean;
  supported: boolean;
  supportsObserved: boolean;
  market: boolean;
  layers: ([string, string, boolean, (on: boolean) => void] | false | undefined)[];
  minPct: number;
  brightness: number;
  setMinPct: (n: number) => void;
  setBrightness: (n: number) => void;
}) {
  const [more, expand] = useState(false);
  const { t, locale } = useI18n();
  const { theme } = useTheme();
  const l = mapCopy[locale],
    d = prefs.depth;
  const colors = zoneColors(theme, d.colors);
  const set = (patch: Partial<typeof d>) => change({ depth: { ...d, ...patch } });
  const layers = options.filter((layer) => !!layer);
  const liquidity = layers.some(([name, , on]) => name === "of.showLiq" && on);
  const zones = depthAllowed && supported && d.visible;
  return (
    <section aria-label={l.filters} className={styles.filters}>
      <div className={styles.layers}>
        {layers.map(([name, hint, on, toggle]) => (
          <button
            type="button"
            key={name}
            onClick={() => toggle(!on)}
            aria-pressed={on}
            title={name === "of.showLiq" ? t(hint) + " " + l.walls : t(hint)}
          >
            {t(name)}
          </button>
        ))}
        {depthAllowed && (
          <button
            type="button"
            className={styles.zone}
            onClick={() => {
              expand(false);
              set({ visible: !d.visible });
            }}
            title={supported ? l.desc : market ? l.periods : l.unsupported}
            disabled={!supported}
            aria-pressed={zones}
          >
            Z-score
          </button>
        )}
      </div>
      {(liquidity || zones) && (
        <div className={styles.sliders}>
          {liquidity && (
            <>
              <Slider
                name={t("of.filterThreshold")}
                hint={t("of.hintMinSize")}
                value={minPct}
                set={setMinPct}
              />
              <Slider
                name={t("of.filterBrightness")}
                hint={t("of.hintBrightness")}
                value={brightness}
                set={setBrightness}
              />
            </>
          )}
          {zones && (
            <>
              <Slider
                name={l.threshold}
                kind="threshold"
                value={d.threshold}
                set={(threshold) => set({ threshold })}
                hint={l.desc}
              />
              <Slider
                name={l.opacity}
                kind="opacity"
                value={d.opacity}
                set={(opacity) => set({ opacity })}
                hint={l.opacityHint}
              />
              <button
                type="button"
                className={styles.more}
                onClick={() => expand(!more)}
                aria-expanded={more}
              >
                {l.colorsLabel}
                <ChevronDown size={13} />
              </button>
            </>
          )}
        </div>
      )}
      {zones && more && (
        <div className={styles.bands}>
          <div>
            <span>{l.bands}</span>
            {BANDS.map((upper, i) => (
              <button
                key={upper}
                type="button"
                aria-pressed={d.bands[i]}
                onClick={() => set({ bands: d.bands.map((v, j) => (i === j ? !v : v)) })}
              >
                {(BANDS[i - 1] ?? 0).toLocaleString(locale)}–{upper.toLocaleString(locale)}
              </button>
            ))}
          </div>
          <div>
            {l.colors.map((name, i) => (
              <label key={name}>
                <input
                  type="color"
                  value={colors[i]}
                  onChange={(e) => set({ colors: d.colors.map((v, j) => (i === j ? e.target.value : v)) })}
                />
                {name}
              </label>
            ))}
            {supportsObserved && <label title={l.observedHint}>
              <input type="checkbox" checked={d.observed} onChange={(e) => set({ observed: e.target.checked })}/>
              {l.observed}
            </label>}
            <label title={l.info}>
              <input
                type="checkbox"
                checked={d.profile}
                onChange={(e) => set({ profile: e.target.checked })}
              />
              {l.left}
            </label>
            <button type="button" onClick={() => set(mapPrefs().depth)}>
              {l.reset}
            </button>
          </div>
          <p className="text-muted">
            {l.desc} {l.partialInfo} {supportsObserved && d.observed && l.observedHint}
          </p>
        </div>
      )}
    </section>
  );
}

// The canvas resolves the visible bar. Keep its selection local so a pointer
// move never re-renders the page or restarts market data effects.
export function StudyValues({ref, study, active, base}: {
  ref: Ref<(index: number, band: number) => void>;
  study: ReturnType<typeof makeStudy>;
  active: Indicator;
  base: string;
}) {
  const {locale} = useI18n();
  const l = mapCopy[locale];
  const [{index, band}, setFocus] = useState({index:-1, band:0});
  useImperativeHandle(ref, () => (i, k) => {
    if (i !== index || k !== band) setFocus({index:i, band:k});
  }, [index, band]);
  const format = (n: number | null | undefined, unit: string, signed = false, approx = false) => {
    if (n == null) return "—";
    return (approx ? "≈" : "") + n.toLocaleString(locale, {
      maximumFractionDigits: unit === "%" ? 1 : Math.abs(n) < .01 ? 8 : 2,
      signDisplay: signed ? "exceptZero" : "auto",
    }) + (unit === "%" ? "%" : unit && " " + unit);
  };
  let content;
  if (study.kind === "flow") {
    const count = active === "trades" || active === "tradeDelta";
    const value = study.values[index];
    content = <>
      <span>{count || active === "volume" ? l[active] : "Δ"} <b data-sign={study.signed && Math.sign(value ?? 0)}>{format(value, count ? "" : base, study.signed)}</b></span>
      {study.cvd && <span>CVD <b>{format(study.cvd[index], base, true)}</b></span>}
    </>;
  } else if (study.kind === "depth") {
    content = study.curves.map((line, side) => (
      <span key={side}>{side ? l.asks : l.bids} <b data-sign={side ? -1 : 1}>{format(line[index]?.value, "USDT", false, line[index]?.partial)}</b></span>
    ));
  } else {
    const cell = study.cells[index]?.[band];
    const from = band ? BANDS[band - 1] : 0;
    content = <span>{l.imbalance} {from.toLocaleString(locale)}–{BANDS[band].toLocaleString(locale)}% <b>{format(cell?.value, "%", true, !cell?.complete)}</b></span>;
  }
  return <div className={styles.studyValues} aria-label={locale === "ru" ? "Значения индикатора" : "Indicator values"}>{content}</div>;
}

export function MapTabs({
  prefs,
  change,
  available,
  active,
  children,
}: Common & { available: Indicator[]; active: Indicator; children?: ReactNode }) {
  const { t, locale } = useI18n();
  const l = mapCopy[locale];
  const labels = { ...l, cvd: "Δ / CVD", one: l.depth + " 1%", eight: l.depth + " 8%" };
  return (
    <div className={styles.tabs}>
      <select className={styles.studyPicker} value={active}
        aria-label={locale === "ru" ? "Индикатор под картой ордеров" : "Order map indicator"}
        onChange={event => change({indicator:available[event.currentTarget.selectedIndex]})}>
        {available.map(key => <option key={key} value={key} label={labels[key]} aria-label={labels[key]}/>)}
      </select>
      {available.map((key) => (
        <button
          key={key}
          type="button"
          aria-pressed={active === key}
          onClick={() => change({ indicator: key })}
          title={key === "cvd" ? t("of.hintDeltaCvd") : undefined}
        >
          {labels[key]}
        </button>
      ))}
      {["volume", "delta", "trades", "tradeDelta"].includes(active) && (
        <label>
          <input
            type="checkbox"
            checked={prefs.cumulative}
            onChange={(e) => change({ cumulative: e.target.checked })}
          />
          {l.cumulative}
        </label>
      )}
      {children}
    </div>
  );
}
