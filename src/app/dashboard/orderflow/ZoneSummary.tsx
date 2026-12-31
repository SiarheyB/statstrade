import type { CSSProperties } from "react";
import type { Locale } from "@/lib/i18n/core";
import { mapCopy, zoneSummary } from "./mapCopy";
import type { MapZone } from "./mapModel";
import styles from "./map.module.css";

export default function ZoneSummary({ zone, pinned, locale }: {zone:MapZone; pinned:boolean; locale:Locale}) {
  const info = zoneSummary(zone, locale);
  return (
    <div className={styles.zoneInfo} data-pinned={pinned} style={{ "--zone": zone.color } as CSSProperties}
      role="status" aria-label={mapCopy[locale].zone} aria-atomic="true">
      <span className={styles.zoneSide}>{pinned ? info.orders : info.side}</span>
      <span>{info.range}{pinned && " USDT"}</span>
      {info.exact != null && <span><b>{pinned ? info.exact : info.compact}</b> USDT</span>}
      <span className={styles.zoneScore}>Z {info.score}</span>
      {zone.observed && <span title={mapCopy[locale].observedHint}>{mapCopy[locale].observedShort}</span>}
      {pinned && <span className={styles.explanation}>{info.explanation}</span>}
    </div>
  );
}
