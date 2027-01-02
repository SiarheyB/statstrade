"use client";

import { useEffect, useState } from "react";

// Карточка-редактор ОДНОЙ фичи (вкл/выкл + числовые поля) — рендерит список
// ключей из FeatureConfig (тот же /api/admin/features, что и раньше в
// AdminFeatures.tsx). Переиспользуется для каждой вкладки на /admin/features
// (AdminFeaturesTabs.tsx) — набор ключей передаётся пропом, сама карточка
// от вкладки не зависит.

type FeatureRow = {
  key: string;
  label: string;
  description: string;
  fieldHelp: Record<string, string>;
  value: { enabled: boolean } & Record<string, unknown>;
};

// Русские подписи и подсказки приходят с конфигурацией сервера.
const descriptions: Record<string, string> = {
  volumeProfile: "Shows traded volume by price on the order map. POC marks peak volume. VAH and VAL bound the value area.",
  divergenceScanner: "Marks regular and hidden divergences between price and delta or CVD on the order map.",
  imbalanceIndicator: "Shows bid/ask imbalance from −1 (bids only) to +1 (asks only) and the number of trades per minute.",
  orderflowDepth: "Shows Z-score zones, delta profile, 1% and 8% depth and spot vs futures for BTC and ETH. Disabling access blocks the depth API. Collection continues.",
  orderflowTape: "Shows volume, trade count, their deltas and cumulative values. Trade count delta also requires depth data. The basic delta and CVD chart stays available.",
  exitEfficiency: "Compares actual exits with the best price during each trade. Uses public candle data from exchanges.",
  monteCarlo: "Estimates the risk of a drawdown by simulating sequences of past trades in the browser. Large values may slow the page.",
  playbooks: "Lets users record setup rules and view statistics for tagged trades.",
  mentorMode: "Anyone with a share link can read the shared statistics. Disabling this feature immediately blocks all existing links.",
  tradeRecommendations: "Shows nearby price levels and breakout factors based on daily Binance candles. The background job updates these levels daily for all users.",
};

const fieldHints: Record<string, string> = {
  bins: "Price levels in the profile. A typical range is 50–200.",
  valueAreaPct: "Fraction of volume in the value area, from 0.1 to 0.99. Enter 0.7 for 70%.",
  minStrength: "Minimum divergence strength from 1 to 5. Higher values show fewer signals.",
  lookbackBars: "Number of candles to search for extremes, typically 20–100.",
  minDivergenceBars: "Minimum gap between extremes in candles, typically 3–10.",
  maxDivergenceBars: "Maximum gap between extremes in candles, typically 20–50.",
  highImbalanceThreshold: "Upper imbalance threshold, from 0 to 1.",
  lowImbalanceThreshold: "Lower imbalance threshold, from −1 to 0.",
  speedWindowMs: "Window in milliseconds. Use one to five minutes in steps of 60000.",
  maxTrades: "Recent trades per calculation, typically 20–100.",
  concurrency: "Simultaneous requests to an exchange, typically 2–5. Higher values may trigger rate limits.",
  simulations: "Number of simulated paths, typically 200–2000.",
  projectedTrades: "Trades per simulated path, typically 50–200.",
  ruinDrawdownPct: "Drawdown from the peak that counts as ruin, in percent. A typical range is 30–70.",
  maxPerUser: "Maximum playbooks per user, typically 10–50.",
  maxLinksPerUser: "Maximum active links per user, typically 3–10.",
  maxDistanceAtr: "Maximum distance to the level in daily ATR units, typically 1–2.",
  minFalseBreakoutAgeDays: "Minimum level age in days for a false breakout, typically 10–30.",
};

const labels: Record<string, string> = {
  orderflowDepth: "Z-score and order book depth",
  orderflowTape: "Trade tape on the order map",
  tradeRecommendations: "Recommendations",
};

const russianLabels: Record<string, string> = {
  volumeProfile: "Профиль объёма (POC, VAH, VAL)",
  divergenceScanner: "Дивергенции цены и дельты или CVD",
  imbalanceIndicator: "Дисбаланс заявок и скорость ленты",
  exitEfficiency: "Эффективность выхода (MFE/MAE)",
  monteCarlo: "Метод Монте-Карло и риск разорения",
  playbooks: "Торговые сценарии",
  mentorMode: "Режим наставника и ссылки на статистику",
};

const fields: Record<string, { en: string; ru: string }> = {
  bins: { en: "Price levels", ru: "Ценовые уровни" },
  valueAreaPct: { en: "Value area fraction", ru: "Доля объёма в зоне стоимости" },
  minStrength: { en: "Minimum strength", ru: "Минимальная сила сигнала" },
  lookbackBars: { en: "Lookback in candles", ru: "Период поиска в свечах" },
  minDivergenceBars: { en: "Minimum gap in candles", ru: "Минимальное расстояние в свечах" },
  maxDivergenceBars: { en: "Maximum gap in candles", ru: "Максимальное расстояние в свечах" },
  highImbalanceThreshold: { en: "Upper threshold", ru: "Верхний порог" },
  lowImbalanceThreshold: { en: "Lower threshold", ru: "Нижний порог" },
  speedWindowMs: { en: "Time window (ms)", ru: "Временное окно (мс)" },
  maxTrades: { en: "Trade limit", ru: "Лимит сделок" },
  concurrency: { en: "Concurrent requests", ru: "Одновременные запросы" },
  simulations: { en: "Simulations", ru: "Число симуляций" },
  projectedTrades: { en: "Trades per simulation", ru: "Сделок за симуляцию" },
  ruinDrawdownPct: { en: "Drawdown threshold (%)", ru: "Порог просадки (%)" },
  maxPerUser: { en: "Playbooks per user", ru: "Сценариев на пользователя" },
  maxLinksPerUser: { en: "Links per user", ru: "Ссылок на пользователя" },
  maxDistanceAtr: { en: "Maximum distance (ATR)", ru: "Максимальное расстояние (ATR)" },
  minFalseBreakoutAgeDays: { en: "Minimum level age (days)", ru: "Минимальный возраст уровня (дни)" },
};

export default function FeatureConfigGroup({ keys, locale = "ru" }: { keys: readonly string[]; locale?: "en" | "ru" }) {
  const en = locale === "en";
  const [loadFailed, setLoadFailed] = useState(false);
  const [rows, setRows] = useState<FeatureRow[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Record<string, string>>>({});
  const [saved, setSaved] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      const res = await fetch("/api/admin/features");
      if (!res.ok) throw new Error(String(res.status));
      if (alive) {
        const rows: FeatureRow[] = ((await res.json()).features ?? []).filter((r: FeatureRow) =>
          keys.includes(r.key),
        );
        if (!alive) return;
        setLoadFailed(rows.length === 0);
        setRows(rows);
        setDrafts(
          Object.fromEntries(
            rows.map((r) => [
              r.key,
              Object.fromEntries(
                Object.entries(r.value).filter(([k]) => k !== "enabled").map(([k, v]) => [k, String(v)]),
              ),
            ]),
          ),
        );
      }
    })().catch(() => {
      if (alive) setLoadFailed(true);
    });
    return () => {
      alive = false;
    };
  }, [keys]);

  async function patch(key: string, body: { enabled?: boolean; config?: Record<string, number> }) {
    setBusy(key);
    setSaved(null);
    setFailure(null);
    try {
      const res = await fetch("/api/admin/features", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key, ...body }),
      });
      if (res.ok) {
        const all: FeatureRow[] = (await res.json()).features ?? [];
        setRows(all.filter((r) => keys.includes(r.key)));
        if (body.config) {
          setSaved(key);
          setTimeout(() => setSaved(null), 1500);
        }
      } else {
        const data = await res.json().catch(() => null);
        setFailure({key, message: en ? "Could not save settings." : data?.error || "Не удалось сохранить настройки."});
      }
    } catch {
      setFailure({key, message: en ? "Could not save settings. Check your connection." : "Не удалось сохранить настройки. Проверьте соединение."});
    } finally {
      setBusy(null);
    }
  }

  function saveConfig(key: string) {
    const draft = drafts[key] ?? {};
    const config: Record<string, number> = {};
    for (const [k, v] of Object.entries(draft)) {
      const n = Number(v);
      if (Number.isFinite(n)) config[k] = n;
    }
    patch(key, { config });
  }

  if (loadFailed) return <p role="alert" className="text-sm text-loss">{en ? "Could not load settings." : "Не удалось загрузить настройки."}</p>;

  return (
    <div className="max-w-2xl space-y-3">
      {rows.map((r) => {
        const label = (en ? labels : russianLabels)[r.key] ?? r.label;
        const numericFields = Object.entries(r.value).filter(([k]) => k !== "enabled");
        return (
          <div key={r.key} className="card p-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="text-sm font-medium">{label}</div>
                {r.description && (
                  <p className="text-xs text-muted mt-1 leading-relaxed max-w-lg">{en ? descriptions[r.key] ?? r.description : r.description}</p>
                )}
              </div>
              <Switch
                label={label}
                on={r.value.enabled}
                disabled={busy === r.key}
                onClick={() => patch(r.key, { enabled: !r.value.enabled })}
              />
            </div>
            <p className="text-[11px] text-faint mt-2">
              {r.value.enabled
                ? en ? "Enabled for all users." : "Сейчас включено — видно всем пользователям."
                : en ? "Hidden for all users." : "Сейчас выключено — скрыто у всех пользователей, независимо от полей ниже."}
            </p>

            {numericFields.length > 0 && (
              <div className="mt-3 space-y-3 border-t border-border pt-3">
                {numericFields.map(([field]) => (
                  <div key={field} className="flex items-start justify-between gap-4">
                    <div className="min-w-0">
                      <div className="text-xs font-medium">{fields[field]?.[locale] ?? field}</div>
                      {r.fieldHelp[field] && (
                        <p className="text-[11px] text-faint mt-0.5 leading-relaxed max-w-md">{en ? fieldHints[field] ?? r.fieldHelp[field] : r.fieldHelp[field]}</p>
                      )}
                    </div>
                    <input
                      type="number"
                      aria-label={fields[field]?.[locale] ?? field}
                      className="mt-0.5 w-24 input-base px-2 py-1 text-sm shrink-0"
                      value={drafts[r.key]?.[field] ?? ""}
                      onChange={(e) =>
                        setDrafts((d) => ({ ...d, [r.key]: { ...d[r.key], [field]: e.target.value } }))
                      }
                    />
                  </div>
                ))}
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => saveConfig(r.key)}
                    disabled={busy === r.key}
                    className="input-base px-3 py-1.5 text-sm hover:border-border-strong disabled:opacity-50"
                  >
                    {en ? "Save" : "Сохранить"}
                  </button>
                  {saved === r.key && <span className="text-xs text-profit">{en ? "Saved" : "Сохранено"}</span>}
                </div>
              </div>
            )}
            {failure?.key === r.key && <p className="mt-2 text-sm text-loss" role="alert">{failure.message}</p>}
          </div>
        );
      })}
      {rows.length === 0 && <div className="card px-4 py-6 text-sm text-faint">{en ? "Loading…" : "Загрузка…"}</div>}
    </div>
  );
}

function Switch({ label, on, disabled, onClick }: { label: string; on: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <button
      role="switch"
      aria-label={label}
      aria-checked={on}
      disabled={disabled}
      onClick={onClick}
      className={`relative inline-flex h-6 w-11 items-center rounded-full transition disabled:opacity-50 shrink-0 ${
        on ? "bg-accent" : "bg-border"
      }`}
    >
      <span className={`inline-block h-4 w-4 rounded-full bg-white transition ${on ? "translate-x-6" : "translate-x-1"}`} />
    </button>
  );
}
