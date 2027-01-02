import { annotationLabel } from "@/lib/annotations";
import type { Bucket, HistBin } from "@/lib/analytics/metrics";
import type { Locale } from "@/lib/i18n/core";

const russianSessions = new Map([
  ["London", "Лондон"],
  ["London/NY", "Лондон / Нью-Йорк"],
  ["New York", "Нью-Йорк"],
  ["Asia", "Азия"],
]);

// Aggregations use stable keys. Translate only the human-readable axis labels.
export function chartLabels(rows: Bucket[], group: "month" | "dow" | "hour" | "session" | "annotation", locale: Locale) {
  if (group === "hour") return rows;
  const format = group === "month" || group === "dow"
    ? new Intl.DateTimeFormat(locale, group === "month"
      ? { month: "short", year: "numeric", timeZone: "UTC" }
      : { weekday: "short", timeZone: "UTC" })
    : null;
  return rows.map((row) => {
    let label = row.label;
    if (group === "annotation") label = annotationLabel(label, locale);
    if (group === "session" && locale === "ru") label = russianSessions.get(label) ?? label;
    if (format && group === "month" && /^\d{4}-(0[1-9]|1[0-2])$/.test(row.key)) {
      label = format.format(new Date(row.key + "-01T00:00:00Z"));
    }
    if (format && group === "dow" && /^[0-6]$/.test(row.key)) {
      // The API numbers Sunday as 0. January 1, 2023 was a Sunday.
      label = format.format(Date.UTC(2023, 0, 1 + Number(row.key)));
    }
    return { ...row, label };
  });
}

export function holdingLabels(rows: HistBin[], locale: Locale) {
  if (locale !== "ru") return rows;
  return rows.map((row) => ({
    ...row,
    label: row.label.replace(/(\d)h$/, "$1 ч").replace(/(\d)d$/, "$1 дн."),
  }));
}
