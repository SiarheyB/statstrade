"use client";

import { memo, useMemo, useState } from "react";
import styles from "./ChartHeader.module.css";
import { BarChart, Bar, XAxis, YAxis, ResponsiveContainer, Tooltip, CartesianGrid, Cell, ReferenceLine } from "recharts";
import { useI18n } from "@/lib/i18n/provider";
import { HelpCircle } from "lucide-react";
import type { Imbalance } from "@/lib/orderflow";
import { zonedParts, type TimezoneId } from "@/lib/timezone";

// ─── Helpers ──────────────────────────────────────────────────────────────


// Всегда показываем дату + время (а не только HH:MM) и в выбранном
// пользователем часовом поясе (zonedParts, как в остальных графиках проекта) —
// иначе при окне в несколько дней подписи по HH:MM выглядят "перепутанными",
// когда дата на самом деле просто перевалила за полночь.
function fmtTime(ms: number, tz: TimezoneId): string {
  const { d, mo, h, mi } = zonedParts(ms, tz);
  const p = (z: number) => String(z).padStart(2, "0");
  return `${p(d)}.${p(mo + 1)} ${p(h)}:${p(mi)}`;
}

// ─── Colors ────────────────────────────────────────────────────────────────

const GRID = "var(--color-border)";
const AXIS = "var(--color-muted)";
const ZERO_LINE = "var(--color-border-strong)";

// Цвет бара в зависимости от imbalance ratio: -1 (зелёный) → 0 (серый) → +1 (красный).
function barColor(r: number): string {
  if (r < -0.3) return "#16c784"; // сильный bid
  if (r < -0.1) return "rgba(22,199,132,0.5)"; // слабый bid
  if (r > 0.3) return "#ea3943"; // сильный ask
  if (r > 0.1) return "rgba(234,57,67,0.5)"; // слабый ask
  return "#3a4354"; // нейтрально
}

// ─── Custom Tooltip ───────────────────────────────────────────────────────

function ImbalanceTooltip({active, payload}: {
  active?: boolean;
  payload?: { payload: { time: number; ratio: number } }[];
}) {
  const { t, timezone, locale } = useI18n();
  const point = payload?.[0]?.payload;
  if (!active || !point) return null;
  const { time, ratio } = point;
  const side = ratio < -.1 ? "Bid" : ratio > .1 ? "Ask" : null;
  const value = ratio.toLocaleString(locale,{minimumFractionDigits:3, maximumFractionDigits:3, signDisplay:"exceptZero"}).replace("-", "−");
  return (
    <div className={styles.panelValues}>
      <span>{fmtTime(time, timezone)}</span>
      <b>{locale === "ru" ? "Коэффициент" : "Ratio"} {value}</b>
      <span className={side === "Bid" ? "text-profit" : side === "Ask" ? "text-loss" : "text-muted"}>
        {t(side ? "of.imbalance" + side + "Dominance" : "of.imbalanceNeutral")}
      </span>
    </div>
  );
}

// ─── Component ────────────────────────────────────────────────────────────

function ImbalanceHeatmap({
  data,
  loading,
  error,
}: {
  data: Imbalance | null;
  loading: boolean;
  error: string | null;
}) {
  const { t, timezone } = useI18n();
  const [heading, setHeading] = useState<HTMLDivElement | null>(null);

  // Хук должен вызываться на каждом рендере в одном и том же порядке —
  // до любых early return (loading/error/empty), иначе React теряет
  // синхронизацию хуков между рендерами ("Rendered more hooks...").
  const chartData = useMemo(() =>
    data ? data.times.map((t, i) => ({ time: t, ratio: data.ratio[i] ?? 0 })) : [],
    [data],
  );

  // Loading state.
  if (loading) {
    return (
      <div className="card p-3 mt-3">
        <div className="text-xs font-medium text-muted mb-2 inline-flex items-center gap-1.5">
          {t("of.imbalanceTitle") || "Bid/Ask Imbalance"}
          <span title={t("of.imbalanceHint")} className="inline-flex cursor-help"><HelpCircle size={12} className="text-faint shrink-0" /></span>
        </div>
        <div className="flex items-center justify-center h-16 text-sm text-faint">
          {t("common.loading")}
        </div>
      </div>
    );
  }

  // Error state.
  if (error) {
    return (
      <div className="card p-3 mt-3">
        <div className="text-xs font-medium text-muted mb-2 inline-flex items-center gap-1.5">
          {t("of.imbalanceTitle") || "Bid/Ask Imbalance"}
          <span title={t("of.imbalanceHint")} className="inline-flex cursor-help"><HelpCircle size={12} className="text-faint shrink-0" /></span>
        </div>
        <div className="text-sm text-loss">
          {error}
        </div>
      </div>
    );
  }

  // Empty state.
  if (!data || data.times.length === 0) {
    return (
      <div className="card p-3 mt-3">
        <div className="text-xs font-medium text-muted mb-2 inline-flex items-center gap-1.5">
          {t("of.imbalanceTitle") || "Bid/Ask Imbalance"}
          <span title={t("of.imbalanceHint")} className="inline-flex cursor-help"><HelpCircle size={12} className="text-faint shrink-0" /></span>
        </div>
        <div className="text-xs text-faint">
          {t("of.noImbalance") || "No imbalance data"}
        </div>
      </div>
    );
  }

  return (
    <div className="card p-3 mt-3">
      <header className={styles.panel}>
        <span className="font-medium inline-flex items-center gap-1.5">
          {t("of.imbalanceTitle")}
          <span title={t("of.imbalanceHint")} className="inline-flex cursor-help">
            <HelpCircle size={12} className="text-faint shrink-0" />
          </span>
        </span>
        <div ref={setHeading}/>
      </header>
      {data && data.alerts && data.alerts.length > 0 && (
        <div className="text-xs text-muted mb-2">
          {data.alerts.length} {t("of.alerts") || "alerts"}
        </div>
      )}
      <div className="w-full" style={{ height: 160 }}>
        <ResponsiveContainer width="100%" height={160}>
          <BarChart
            data={chartData}
            margin={{ top: 4, right: 4, left: 4, bottom: 0 }}
          >
            <CartesianGrid stroke={GRID} strokeDasharray="3 3" horizontal={false} />
            <XAxis
              dataKey="time"
              type="number"
              domain={[data.times[0], data.times[data.times.length - 1]]}
              tickFormatter={(ms: number) => fmtTime(ms, timezone)}
              tick={{ fill: AXIS, fontSize: 9 }}
              stroke={GRID}
              minTickGap={40}
            />
            <YAxis
              type="number"
              domain={[-1.1, 1.1]}
              tickFormatter={(v: number) => v.toFixed(1)}
              tick={{ fill: AXIS, fontSize: 9 }}
              stroke={GRID}
              width={30}
            />
            {heading && <Tooltip portal={heading} isAnimationActive={false}
              content={<ImbalanceTooltip/>} cursor={{ fill: "var(--color-fg)", fillOpacity: .06 }}/>}
            <ReferenceLine y={0} stroke={ZERO_LINE} strokeWidth={1} />
            <Bar dataKey="ratio" isAnimationActive={false} minPointSize={1}>
              {chartData.map((entry, idx) => (
                <Cell key={idx} fill={barColor(entry.ratio)} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export default memo(ImbalanceHeatmap);
