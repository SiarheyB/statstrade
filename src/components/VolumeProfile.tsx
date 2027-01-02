"use client";

import { memo, useCallback, useMemo, useState } from "react";
import styles from "./ChartHeader.module.css";
import { ProfileValues } from "./ChartHeader";
import { HelpCircle } from "lucide-react";
import {
  BarChart,
  Bar,
  Cell,
  XAxis,
  YAxis,
  ResponsiveContainer,
  Tooltip,
  ReferenceLine,
  ReferenceArea,
  CartesianGrid,
} from "recharts";
import { useI18n } from "@/lib/i18n/provider";

// ─── Types (mirror from lib/orderflow.ts) ─────────────────────────────────

export type VolumeProfileLevel = {
  price: number;
  volume: number;
  isPoc: boolean;
  isVa: boolean;
  pct: number;
};

export type VolumeProfile = {
  poc: number;
  vah: number;
  val: number;
  levels: VolumeProfileLevel[];
  totalVolume: number;
  pocVolume: number;
  valueAreaVolume: number;
  valueAreaPct: number;
  binSize: number;
};

// ─── Colors ───────────────────────────────────────────────────────────────

const HVN_COLOR = "#16c784"; // зелёный — высокий объём
const LVN_COLOR = "#3a4354"; // тёмно-серый — низкий объём
const POC_COLOR = "#3ef2a3"; // зелёный — POC (максимум), в цвет линии POC на графике
const VA_BG = "rgba(22,199,132,0.06)"; // фон Value Area
const GRID = "var(--color-border)";
const AXIS = "var(--color-muted)";

// ─── Helpers ──────────────────────────────────────────────────────────────

function fmtVal(v: number): string {
  if (v >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(2)}K`;
  return v.toFixed(0);
}

function fmtP(p: number): string {
  if (p >= 1000) return Math.round(p).toLocaleString("en-US");
  if (p >= 1) return p.toFixed(2);
  return p.toPrecision(4);
}

// ─── Custom Tooltip ───────────────────────────────────────────────────────

type Units = { base?: string; symbol?: string };

function VPTooltip({active, payload, base, symbol}: Units & {
  active?: boolean;
  payload?: { payload: VolumeProfileLevel }[];
}) {
  const { locale } = useI18n();
  const level = payload?.[0]?.payload;
  if (!active || !level) return null;
  return <div className={styles.panelValues}><ProfileValues level={level} locale={locale} base={base} symbol={symbol}/></div>;
}

// ─── Component ────────────────────────────────────────────────────────────

function VolumeProfileComponent({
  data,
  loading,
  error,
  base,
  symbol,
}: Units & {
  data: VolumeProfile | null;
  loading: boolean;
  error: string | null;
}) {
  const { t } = useI18n();

  // Loading state.
  if (loading) {
    return (
      <div className="card p-3">
        <div className="text-xs font-medium text-muted mb-2 inline-flex items-center gap-1.5">
          {(t("of.volumeProfile") as string) || "Volume Profile"}
          <span title={(t("of.volumeProfileHint") as string) || undefined} className="inline-flex cursor-help">
            <HelpCircle size={12} className="text-faint shrink-0" />
          </span>
        </div>
        <div className="flex items-center justify-center h-48 text-sm text-faint">
          {t("common.loading") as string}
        </div>
      </div>
    );
  }

  // Error state.
  if (error) {
    return (
      <div className="card p-3">
        <div className="text-xs font-medium text-muted mb-2 inline-flex items-center gap-1.5">
          {(t("of.volumeProfile") as string) || "Volume Profile"}
          <span title={(t("of.volumeProfileHint") as string) || undefined} className="inline-flex cursor-help">
            <HelpCircle size={12} className="text-faint shrink-0" />
          </span>
        </div>
        <div className="flex items-center justify-center h-48 text-sm text-loss">
          {error}
        </div>
      </div>
    );
  }

  // Empty state.
  if (!data || data.levels.length === 0) {
    return (
      <div className="card p-3">
        <div className="text-xs font-medium text-muted mb-2 inline-flex items-center gap-1.5">
          {(t("of.volumeProfile") as string) || "Volume Profile"}
          <span title={(t("of.volumeProfileHint") as string) || undefined} className="inline-flex cursor-help">
            <HelpCircle size={12} className="text-faint shrink-0" />
          </span>
        </div>
        <div className="flex items-center justify-center h-48 text-sm text-faint">
          {(t("of.noVolumeProfile") as string) || "No data"}
        </div>
      </div>
    );
  }

  return <VolumeProfileChart data={data} base={base} symbol={symbol} />;
}

export default memo(VolumeProfileComponent);

// ─── Chart (separate component to keep re-renders contained) ──────────────

function VolumeProfileChart({ data, base, symbol }: Units & { data: VolumeProfile }) {
  const [heading, setHeading] = useState<HTMLDivElement | null>(null);
  const { t, locale } = useI18n();
  const en = locale === "en";
  const valuePercent = (data.valueAreaPct * 100).toFixed(0);

  // Sort levels by price ascending (Y axis).
  const chartData = useMemo(() => {
    return [...data.levels].sort((a, b) => a.price - b.price);
  }, [data.levels]);

  // Find the max volume for scaling.
  const maxVol = useMemo(
    () => Math.max(...chartData.map((l) => l.volume)),
    [chartData],
  );

  const barFill = useCallback((entry: VolumeProfileLevel) => {
    if (entry.isPoc) return POC_COLOR;
    // HVN: выше 50% от max → зелёный
    if (entry.pct >= 50) return HVN_COLOR;
    // LVN: ниже 20% от max → затемнённый
    if (entry.pct < 20) return LVN_COLOR;
    // Средний объём — полупрозрачный зелёный
    return "rgba(22,199,132,0.35)";
  }, []);

  const numTicks = Math.min(chartData.length, 10);

  return (
    <div className="card p-3">
      <header className={styles.panel}>
        <span className="font-medium inline-flex items-center gap-1.5">
          {t("of.volumeProfile")}
          <span title={t("of.volumeProfileHint")} className="inline-flex cursor-help">
            <HelpCircle size={12} className="text-faint shrink-0" />
          </span>
        </span>
        <div ref={setHeading}/>
      </header>

      {/* Value Area labels */}
      <div className="flex flex-wrap items-center gap-3 mb-2 text-[11px] text-faint tabular-nums">
        <span title={(t("of.vpPocHint") as string) || undefined}>
          POC: <span className="text-accent font-medium">{fmtP(data.poc)}</span>
        </span>
        <span title={(t("of.vpVahHint") as string) || undefined}>
          VAH: <span className="text-profit">{fmtP(data.vah)}</span>
        </span>
        <span title={(t("of.vpValHint") as string) || undefined}>
          VAL: <span className="text-loss">{fmtP(data.val)}</span>
        </span>
        <span className="text-faint/60" title={(t("of.vpVolHint") as string) || undefined}>
          {en ? "Vol" : "Объём"}: {fmtVal(data.totalVolume)}
        </span>
      </div>

      {/* Horizontal bar chart: price on Y, volume on X */}
      <div className="w-full">
        <ResponsiveContainer width="100%" height={300}>
          <BarChart
            data={chartData}
            layout="vertical"
            margin={{ top: 4, right: 8, left: 4, bottom: 0 }}
            barCategoryGap={1}
          >
            <CartesianGrid stroke={GRID} strokeDasharray="3 3" horizontal={false} />
            <XAxis
              type="number"
              tick={{ fill: AXIS, fontSize: 10 }}
              tickFormatter={fmtVal}
              domain={[0, maxVol * 1.1]}
              tickLine={false}
              axisLine={false}
            />
            <YAxis
              type="number"
              dataKey="price"
              domain={["dataMin", "dataMax"]}
              tick={{ fill: AXIS, fontSize: 10 }}
              tickFormatter={fmtP}
              tickCount={numTicks}
              tickLine={false}
              axisLine={false}
              width={60}
              orientation="right"
            />
            {heading && <Tooltip portal={heading} isAnimationActive={false}
              content={<VPTooltip base={base} symbol={symbol}/>} cursor={{ fill: "var(--color-fg)", fillOpacity: .06 }}/>}

            {/* Value Area background */}
            <ReferenceArea
              y1={data.val}
              y2={data.vah}
              fill={VA_BG}
              stroke="none"
            />

            {/* POC reference line */}
            <ReferenceLine
              y={data.poc}
              stroke={POC_COLOR}
              strokeWidth={1.5}
              strokeDasharray="4 2"
              label={{
                value: "POC",
                position: "insideTopRight",
                fill: POC_COLOR,
                fontSize: 10,
              }}
            />

            {/* VAH reference line */}
            <ReferenceLine
              y={data.vah}
              stroke="#16c784"
              strokeWidth={1}
              strokeDasharray="3 3"
              label={{
                value: "VAH",
                position: "insideTopRight",
                fill: "#16c784",
                fontSize: 10,
              }}
            />

            {/* VAL reference line */}
            <ReferenceLine
              y={data.val}
              stroke="#ea3943"
              strokeWidth={1}
              strokeDasharray="3 3"
              label={{
                value: "VAL",
                position: "insideTopRight",
                fill: "#ea3943",
                fontSize: 10,
              }}
            />

            <Bar dataKey="volume" isAnimationActive={false} minPointSize={1}>
              {chartData.map((entry, idx) => (
                <Cell key={idx} fill={barFill(entry)} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>

      {/* Legend */}
      <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-faint">
        <span className="inline-flex items-center gap-1.5" title={en ? "High volume node — at least 50% of peak volume, a potential support or resistance level" : "Узел высокого объёма — не менее 50% максимального объёма, возможная поддержка или сопротивление"}>
          <span className="inline-block h-2 w-2 rounded-sm" style={{ background: HVN_COLOR }} />
          HVN
        </span>
        <span className="inline-flex items-center gap-1.5" title={en ? "Low volume node — less than 20% of peak volume. Price may move through quickly." : "Узел низкого объёма — менее 20% максимального объёма. Цена может пройти быстро."}>
          <span className="inline-block h-2 w-2 rounded-sm" style={{ background: LVN_COLOR }} />
          LVN
        </span>
        <span className="inline-flex items-center gap-1.5" title={en ? "Point of control — the price with the highest volume" : "Уровень максимального объёма"}>
          <span className="inline-block h-2 w-2 rounded-sm" style={{ background: POC_COLOR }} />
          POC
        </span>
        <span className="inline-flex items-center gap-1.5" title={en ? `Value area — the price range containing ${valuePercent}% of total volume` : `Зона стоимости — диапазон цен с ${valuePercent}% всего объёма`}>
          <span className="inline-block h-3 w-3 rounded-sm" style={{ background: VA_BG }} />
          {en ? "Value Area" : "Зона стоимости"} ({valuePercent}%)
        </span>
      </div>
    </div>
  );
}
