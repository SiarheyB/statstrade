import { useEffect, useImperativeHandle, useMemo, useState, type CSSProperties, type ReactNode, type Ref } from "react";
import { X } from "lucide-react";
import type { Locale } from "@/lib/i18n/core";
import { mapCopy, zoneSummary } from "./mapCopy";
import type { MapZone } from "./mapModel";
import styles from "./map.module.css";

export type ZoneReadout = (hit: MapZone | undefined, click: boolean) => MapZone | undefined;

type Props = {
  ref: Ref<ZoneReadout>;
  locale: Locale;
  regions: MapZone[];
  children: ReactNode;
};

// Keep pointer updates local to the header. The canvas already hit-tests each painted band.
export default function ZoneSummary({ ref, locale, regions, children }: Props) {
  const [selection, setSelection] = useState<{ zone: MapZone; pinned: boolean }>();
  const pin = selection?.pinned ? selection.zone : undefined;
  // Live snapshots replace the objects, but the candle and depth band identify the same zone.
  const pinned = useMemo(() => pin && regions.find(z => z.start === pin.start && z.band === pin.band), [regions, pin]);
  const zone = selection?.pinned ? pinned : selection?.zone;

  useImperativeHandle(ref, () => (hit, click) => {
    const next = click ? hit : pinned ?? hit;
    const keep = click ? !!hit && hit !== pinned : !!pinned;
    if (next !== selection?.zone || keep !== !!selection?.pinned) {
      setSelection(next && { zone: next, pinned: keep });
    }
    return next;
  }, [selection, pinned]);

  useEffect(() => {
    if (!pinned) return;
    const close = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setSelection(undefined);
    };
    window.addEventListener("keydown", close, true);
    return () => window.removeEventListener("keydown", close, true);
  }, [pinned]);

  if (!zone) return children;
  const l = mapCopy[locale];
  const info = zoneSummary(zone, locale);
  const volume = pinned ? info.exact : info.compact;
  return (
    <>
      <div className={styles.zone} data-pinned={!!pinned} style={{ "--zone": zone.color } as CSSProperties}
        role="status" aria-label={l.zone} aria-atomic="true">
        <span className={styles.zoneLine}>
          <span className={styles.zoneSide}>
            {pinned && <span className={styles.orderLabel}>{info.orders}</span>}
            <span className={styles.shortLabel}>{info.side}</span>
          </span>
          {volume != null && <span className={styles.zoneVolume}><b>{volume}</b> USDT</span>}
        </span>
        <span className={styles.zoneLine}>
          <span>{info.range}{pinned && " USDT"}</span>
          {pinned ? <span className={styles.explanation}>{info.explanation}</span>
            : <span className={styles.zoneScore}>{info.score}</span>}
        </span>
      </div>
      {pinned && <button className={styles.icon} type="button" aria-label={l.close} onClick={() => setSelection(undefined)}>
        <X size={15}/>
      </button>}
    </>
  );
}
