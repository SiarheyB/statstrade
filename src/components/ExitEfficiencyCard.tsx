"use client";

import { useEffect, useMemo, useState } from "react";
import { TrendingUp } from "lucide-react";
import type { AccountSummary } from "@/lib/types";
import type { ScopeAccount } from "@/lib/analytics/metrics";
import { useI18n } from "@/lib/i18n/provider";
import { Term } from "@/components/Term";
import { fmtPct, fmtUsd, fmtSymbol } from "@/lib/format";
import { scopeLabel } from "@/lib/analytics/scopeLabel";

type FeatureValue = { enabled: boolean; maxTrades: number; concurrency: number };

// Сводка приходит ГОТОВОЙ из /api/exit-efficiency: MFE/MAE считаются один раз
// фоново и лежат в БД (см. lib/analytics/mfe.ts). Раньше этот компонент по
// кнопке сам ходил за свечами к бирже — до maxTrades HTTP-запросов, десятки
// секунд, и результат нигде не сохранялся.
type Summary = {
  simulated?: boolean;
  excludesDemo?: boolean;
  analyzed: number;
  skipped: number;
  pending: number;
  avgMfePct: number;
  avgMaePct: number;
  avgCapturedPct: number;
  leftOnTableUsd: number;
  worst: { id: string; symbol: string; capturedPct: number }[];
};

export function ExitEfficiencyCard({
  scope: scopeAccounts,
  accountId = "all",
  accounts,
}: {
  // Пары (счёт, биржа) из выборки — считает сервер. Раньше сюда приходил весь
  // массив сделок, из которого брались ровно эти две колонки.
  accountId?: string;
  scope: ScopeAccount[];
  accounts: AccountSummary[];
}) {
  const { t, locale } = useI18n();
  const [feature, setFeature] = useState<FeatureValue | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const url = "/api/exit-efficiency" + (accountId === "all" ? "" : "?accountId=" + encodeURIComponent(accountId));
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  const scope = useMemo(() => scopeLabel(scopeAccounts, accounts, locale), [scopeAccounts, accounts, locale]);

  useEffect(() => {
    let alive = true;
    fetch("/api/features?key=exitEfficiency")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (alive && j) setFeature(j.value);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  // Сводка дешёвая (агрегат в SQL), поэтому грузится сразу — кнопка больше не
  // нужна как «защита от дорогого расчёта», она осталась только чтобы
  // перечитать результат, пока фоновая очередь досчитывается.
  useEffect(() => {
    if (!feature?.enabled) return;
    let alive = true;
    fetch(url)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (alive && j) setSummary(j);
        if (alive && !j) setFailed(true);
      })
      .catch(() => { if (alive) setFailed(true); });
    return () => {
      alive = false;
    };
  }, [feature?.enabled, url]);

  if (!feature || !feature.enabled || scopeAccounts.length === 0) return null;

  async function run() {
    setBusy(true);
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error("Exit analysis unavailable");
      setSummary(await res.json());
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card p-5">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h3 className="font-medium text-sm flex items-center gap-1.5">
          <TrendingUp size={15} className="text-accent" />
          <Term desc={t(summary?.simulated ? "an.simulated" : "an.exitEfficiencyHint")}>{t("an.exitEfficiency")}</Term>
        </h3>
        <button
          onClick={run}
          disabled={busy}
          title={t("an.exitEfficiencyRunHint", { max: feature.maxTrades })}
          className="input-base text-xs py-1.5 px-3 hover:border-border-strong disabled:opacity-50"
        >
          {busy ? t("common.loading") : t("an.exitEfficiencyRun")}
        </button>
      </div>
      <p className="text-xs text-muted mt-1">
        {t(summary?.simulated ? "an.simulated" : "an.exitEfficiencyIntro")}
      </p>
      {!summary?.simulated && <p className="text-xs text-muted mt-1">{t("an.exitEfficiencyCryptoOnly")}</p>}
      {summary?.excludesDemo && <p className="text-xs text-muted mt-1">{t("an.excludesDemo")}</p>}
      {scope && !summary?.excludesDemo && (
        <p className="text-xs text-muted mt-1">
          <Term desc={t("an.scopeHint")}>{t("an.scopeLabel")}</Term>: {scope}
        </p>
      )}

      {failed && <p role="alert" className="text-loss text-sm">{t("common.error")}</p>}
      {summary && (
        <div className="mt-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Stat label={<Term name="MFE">{t("trades.chart.mfe")}</Term>} value={fmtPct(summary.avgMfePct)} tone="profit" />
            <Stat label={<Term name="MAE">{t("trades.chart.mae")}</Term>} value={fmtPct(summary.avgMaePct)} tone="loss" />
            <Stat
              label={<Term name="Captured">{t("trades.chart.captured")}</Term>}
              value={fmtPct(summary.avgCapturedPct, 0)}
              tone={summary.avgCapturedPct >= 0 ? "profit" : "loss"}
            />
            <Stat
              label={<Term desc={t("an.leftOnTableHint")}>{t("an.leftOnTable")}</Term>}
              value={fmtUsd(summary.leftOnTableUsd)}
              tone="loss"
            />
          </div>
          <p className="mt-3 text-xs text-muted">
            {t(summary.simulated ? "an.simulatedCount" : "an.exitEfficiencyAnalyzed", { n: summary.analyzed, skipped: summary.skipped })}
          </p>
          {summary.avgCapturedPct < 0 && <p className="mt-1 text-xs text-muted">{t("an.negativeCapture")}</p>}
          {summary.skipped > 0 && <p className="mt-1 text-xs text-muted">{t("an.exitEfficiencySkippedHint")}</p>}
          {summary.pending > 0 && (
            <p className="mt-1 text-xs text-muted">{t("an.exitEfficiencyPending", { n: summary.pending })}</p>
          )}
          {summary.worst.length > 0 && (
            <div className="mt-3 space-y-1">
              <div className="text-xs text-muted">
                <Term desc={t("an.exitEfficiencyWorstHint")}>{t("an.exitEfficiencyWorst")}</Term>
              </div>
              {summary.worst.map(({ id, symbol, capturedPct }) => (
                <div key={id} className="flex items-center justify-between text-xs">
                  <span>{fmtSymbol(symbol)}</span>
                  <span className={capturedPct >= 0 ? "text-profit" : "text-loss"}>{fmtPct(capturedPct, 0)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Stat({ label, value, tone }: { label: React.ReactNode; value: string; tone: "profit" | "loss" }) {
  return (
    <div>
      <div className="text-xs text-muted">{label}</div>
      <div className={`text-lg font-semibold tabular-nums ${tone === "profit" ? "text-profit" : "text-loss"}`}>
        {value}
      </div>
    </div>
  );
}
