import { BANDS, type Panel } from "@/lib/depth";
import type { Locale } from "@/lib/i18n/core";
import { copy } from "./copy";

const formatters = {
  ru: new Intl.NumberFormat("ru", { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
  en: new Intl.NumberFormat("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
};

export default function DepthCoverage({ coverage, locale, className }: {
  coverage: NonNullable<Panel["coverage"]>;
  locale: Locale;
  className: string;
}) {
  const l = copy[locale];
  const percent = (bps: number) => {
    const prefix = bps === 0 ? "<" : bps >= BANDS[BANDS.length - 1] * 100 ? "≥" : "";
    return prefix + formatters[locale].format(Math.max(1, bps) / 100) + "%";
  };
  return (
    <span className={className} title={l.coverageHint}>
      {l.bids} {percent(coverage[0])} · {l.asks} {percent(coverage[1])}
    </span>
  );
}
