"use client";

import { useCallback, useEffect, useImperativeHandle, useMemo, useState, type ReactNode, type Ref } from "react";
import { Pin, X } from "lucide-react";
import { fmtDateDM, fmtTimeHM, type Candle } from "@/lib/candlestickChart";
import { useI18n } from "@/lib/i18n/provider";
import type { Locale } from "@/lib/i18n/core";
import type { VolumeProfileLevel } from "./VolumeProfile";
import styles from "./ChartHeader.module.css";

type Zone = { start: number; band: number };
type Point<Z> = {
  time: number;
  price: number;
  candle?: Candle;
  profile?: VolumeProfileLevel;
  wall?: { price: number; volume: number; side?: "bid" | "ask" };
  imbalance?: { value: number | null; complete: boolean };
  zone?: Z;
};

export type ChartReadout<Z = never> = {
  update: (point?: Point<Z>, click?: boolean) => void;
  anchor?: { time: number; price: number };
  clear: () => void;
};

type Props<Z> = {
  ref: Ref<ChartReadout<Z>>;
  symbol: string;
  interval: string;
  last?: Candle;
  base?: string;
  icon?: ReactNode;
  fullscreen: ReactNode;
  children?: (time?: string) => ReactNode;
  onLeave: () => void;
  zones?: Z[];
  renderZone?: (zone: Z, pinned: boolean) => ReactNode;
  showWalls?: boolean;
  showProfile: boolean;
};

const copy = {
  ru: {
    fields: ["Открытие", "Максимум", "Минимум", "Закрытие"], pin: "Закрепить данные", close: "Закрыть",
    pinned: "Закреплено", cursor: "Цена курсора", latest: "Последняя свеча", price: "Цена", volume: "Объём",
    profile: "Профиль", max: "от максимума", limit: "Лимит",
    imbalance:"Дисбаланс", ratio:"Коэффициент", bids:"Биды преобладают", asks:"Аски преобладают", neutral:"Равновесие",
  },
  en: {
    fields: ["Open", "High", "Low", "Close"], pin: "Pin values", close: "Close",
    pinned: "Pinned", cursor: "Cursor price", latest: "Latest candle", price: "Price", volume: "Volume",
    profile: "Profile", max: "of maximum", limit: "Limit",
    imbalance:"Imbalance", ratio:"Ratio", bids:"Bid dominance", asks:"Ask dominance", neutral:"Balanced",
  },
};

function numbers(locale: Locale) {
  const format = (digits: number, signed = false, min = digits) => {
    const formatter = new Intl.NumberFormat(locale, {
      minimumFractionDigits: min, maximumFractionDigits: digits, signDisplay: signed ? "exceptZero" : "auto",
    });
    return (value: number) => formatter.format(value).replace("-", "−");
  };
  return {
    price: Array.from({length: 9}, (_, i) => format(i)),
    diff: Array.from({length: 9}, (_, i) => format(i, true)),
    volume: format(8, false, 0), ratio: format(1),
  };
}
const formats = { ru: numbers("ru"), en: numbers("en") };
const fields = ["o", "h", "l", "c"] as const;

function precision(price: number, symbol?: string) {
  if (symbol?.endsWith("/JPY")) return 3;
  const p = Math.abs(price);
  if (p >= 10) return 2;
  return p ? Math.min(8, Math.max(5, 3 - Math.floor(Math.log10(p)))) : 2;
}

export function ProfileValues({ level, base, locale, symbol }: { level: VolumeProfileLevel; base?: string; locale: Locale; symbol?:string }) {
  const fmt = formats[locale], l = copy[locale];
  return <>
    <span><span className={styles.label}>{l.price} </span><b>{fmt.price[precision(level.price, symbol)](level.price)}</b></span>
    <span><span className={styles.label}>{l.volume} </span><b>{fmt.volume(level.volume)}{base && " " + base}</b></span>
    <span>{fmt.ratio(level.pct)}%<span className={styles.label}> {l.max}</span></span>
    {level.isPoc && <b className={styles.tag}>POC</b>}
    {level.isVa && <b className={styles.tag}>VA</b>}
  </>;
}

function Quotes({ candle, locale, symbol }: { candle?: Candle; locale: Locale; symbol: string }) {
  const fmt = formats[locale];
  const digits = precision(candle?.c ?? 0, symbol);
  const delta = candle ? candle.c - candle.o : 0;
  const pct = candle?.o ? delta / candle.o * 100 : null;
  return <div className={styles.quotes} data-direction={Math.sign(delta)}>
    <div className={styles.fields}>
      {fields.map((field, i) => {
        const value = candle ? fmt.price[digits](candle[field]) : "—";
        return <span key={field} aria-label={copy[locale].fields[i] + " " + value}>
          <small>{field.toUpperCase()}</small>{value}
        </span>;
      })}
    </div>
    {candle ? <span className={styles.change}>
      <span>{fmt.diff[digits](delta)}</span>
      {pct !== null && <b>{fmt.diff[pct !== 0 && Math.abs(pct) < .005 ? 3 : 2](pct)}%</b>}
    </span> : <span className={styles.change}>—</span>}
  </div>;
}

// The canvas already does hit testing once per animation frame. Keep that
// high-frequency state here, outside both pages and their data effects.
export default function ChartHeader<Z extends Zone = never>({
  ref, symbol, interval, last, base, icon, fullscreen, children, onLeave,
  zones, renderZone, showWalls, showProfile,
}: Props<Z>) {
  const { locale, timezone, t } = useI18n();
  const l = copy[locale], fmt = formats[locale];
  const [selection, setSelection] = useState<{point: Point<Z>; pinned:boolean}>();
  const pin = selection?.pinned ? selection.point : undefined;
  // Live depth frames replace zone objects. Rebind the pin by candle and
  // band, and drop it if the layer or that particular band disappears.
  const pinnedZone = pin?.zone;
  const currentZone = useMemo(() => pinnedZone && zones?.find(z =>
    z.start === pinnedZone.start && z.band === pinnedZone.band), [pinnedZone, zones]);
  const pinned = !!pin && (!pin.zone || !!currentZone) && (!pin.wall || showWalls === true) && (!pin.profile || showProfile);
  const focus = selection?.pinned && !pinned ? undefined : selection?.point;
  const zone = currentZone ?? focus?.zone;
  const wall = focus?.wall;
  const imbalance = focus?.imbalance;
  const profile = focus?.profile;
  const candle = focus ? focus.candle : last;
  const clear = useCallback(() => setSelection(undefined), []);
  const dismiss = useCallback(() => { clear(); onLeave(); }, [clear, onLeave]);

  useImperativeHandle(ref, () => ({
    clear,
    anchor: pinned ? pin : undefined,
    update(point, click) {
      if (pinned && !click) return;
      if (!point) { if (selection) clear(); return; }
      if (!click && focus && focus.candle === point.candle && focus.zone === point.zone &&
        focus.profile === point.profile && focus.imbalance === point.imbalance &&
        focus.wall?.volume === point.wall?.volume &&
        focus.wall?.price === point.wall?.price && focus.wall?.side === point.wall?.side &&
        (focus.candle || focus.time === point.time) && (base || focus.price === point.price)) return;
      setSelection({point, pinned: !!click && (!pinned || (!!point.zone && point.zone !== currentZone))});
    },
  }), [clear, pin, pinned, selection, focus, base, currentZone]);

  useEffect(() => {
    if (!pinned) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      dismiss();
    };
    window.addEventListener("keydown", escape, true);
    return () => window.removeEventListener("keydown", escape, true);
  }, [pinned, dismiss]);

  const stamp = (time: number) => fmtDateDM(time, timezone) + " · " + fmtTimeHM(time, timezone);
  const price = (p: number) => fmt.price[precision(p, symbol)](p);
  const toggle = () => {
    if (pinned) dismiss();
    else if (focus) setSelection({point: focus, pinned: true});
    else if (last) setSelection({point: {time: last.t, price: last.c, candle: last}, pinned: true});
  };

  return <div className={styles.container} data-chart-header="" onMouseLeave={onLeave}>
    <div role="group" aria-label={symbol + " · " + interval} className={styles.row}>
      <div className={styles.ticker}>{icon}<strong>{symbol}</strong><span>{interval}</span></div>
      <Quotes candle={candle} locale={locale} symbol={symbol}/>
      {zone && renderZone ? renderZone(zone, pinned)
        : imbalance && focus ? <div className={styles.context}>
          <strong>{l.imbalance} · {fmtTimeHM(candle?.t ?? focus.time, timezone)}</strong>
          <span><span className={styles.label}>{l.ratio} </span><b>
            {imbalance.value == null ? "—" : (imbalance.complete ? "" : "≈") + fmt.diff[3](imbalance.value / 100)}
          </b></span>
          {imbalance.value != null && <span>{imbalance.value > 10 ? l.bids : imbalance.value < -10 ? l.asks : l.neutral}</span>}
        </div>
        : profile ? <div className={styles.context}>
          <strong>{l.profile}</strong><ProfileValues level={profile} base={base} locale={locale} symbol={symbol}/>
        </div>
        : wall && focus ? <div className={styles.context} data-side={wall.side}>
          <strong><span className={styles.wide}>{t("of.tipLimitOrder")}</span><span className={styles.narrow}>{l.limit}</span></strong>
          <span><span className={styles.label}>{l.price} </span><b>≈{price(wall.price)} {symbol.slice(base?.length)}</b></span>
          <span><span className={styles.label}>{l.volume} </span><b>{fmt.volume(wall.volume)} {base}</b></span>
        </div>
        : children?.(focus && stamp(candle?.t ?? focus.time)) ?? <div className={styles.context}>
          {focus ? <><strong>{stamp(candle?.t ?? focus.time)}</strong><span>{l.cursor} <b>{price(focus.price)}</b></span></>
            : last && <><strong>{l.latest}</strong><span>{stamp(last.t)}</span></>}
        </div>}
      <div className={styles.actions}>
        <button type="button" aria-label={pinned ? l.close : l.pin} aria-pressed={pinned}
          disabled={!focus && !last} onClick={toggle}>
          {pinned ? <X size={15}/> : <Pin size={15}/>}
        </button>
        {fullscreen}
      </div>
      {pinned && focus && <div className={styles.expanded}>
        <strong>{l.pinned} · {stamp(candle?.t ?? focus.time)}</strong>
        {candle && !zone && !wall && !profile && fields.map((k,i) =>
          <span key={k}>{l.fields[i]} <b>{price(candle[k])}</b></span>)}
        {(profile || wall || zone) && <span>{l.cursor} <b>{price(focus.price)}</b></span>}
      </div>}
    </div>
  </div>;
}
