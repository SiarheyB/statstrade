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

export default function FeatureConfigGroup({ keys }: { keys: string[] }) {
  const [rows, setRows] = useState<FeatureRow[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Record<string, string>>>({});
  const [saved, setSaved] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      const res = await fetch("/api/admin/features");
      if (res.ok && alive) {
        const rows: FeatureRow[] = ((await res.json()).features ?? []).filter((r: FeatureRow) =>
          keys.includes(r.key),
        );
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
    })();
    return () => {
      alive = false;
    };
    // keys — статический литерал на вызывающей стороне (не state), незачем
    // гонять эффект заново при каждом рендере родителя.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys.join(",")]);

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
        setFailure({key, message: data?.error || "Не удалось сохранить настройки."});
      }
    } catch {
      setFailure({key, message: "Не удалось сохранить настройки. Проверьте соединение."});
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

  return (
    <div className="max-w-2xl space-y-3">
      {rows.map((r) => {
        const numericFields = Object.entries(r.value).filter(([k]) => k !== "enabled");
        return (
          <div key={r.key} className="card p-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="text-sm font-medium">{r.label}</div>
                {r.description && (
                  <p className="text-xs text-muted mt-1 leading-relaxed max-w-lg">{r.description}</p>
                )}
              </div>
              <Switch
                on={r.value.enabled}
                disabled={busy === r.key}
                onClick={() => patch(r.key, { enabled: !r.value.enabled })}
              />
            </div>
            <p className="text-[11px] text-faint mt-2">
              {r.value.enabled
                ? "Сейчас включено — видно всем пользователям."
                : "Сейчас выключено — скрыто у всех пользователей, независимо от полей ниже."}
            </p>

            {numericFields.length > 0 && (
              <div className="mt-3 space-y-3 border-t border-border pt-3">
                {numericFields.map(([field]) => (
                  <div key={field} className="flex items-start justify-between gap-4">
                    <div className="min-w-0">
                      <div className="text-xs font-medium">{field}</div>
                      {r.fieldHelp[field] && (
                        <p className="text-[11px] text-faint mt-0.5 leading-relaxed max-w-md">{r.fieldHelp[field]}</p>
                      )}
                    </div>
                    <input
                      type="number"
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
                    Сохранить
                  </button>
                  {saved === r.key && <span className="text-xs text-profit">Сохранено</span>}
                </div>
              </div>
            )}
            {failure?.key === r.key && <p className="mt-2 text-sm text-loss" role="alert">{failure.message}</p>}
          </div>
        );
      })}
      {rows.length === 0 && <div className="card px-4 py-6 text-sm text-faint">Загрузка…</div>}
    </div>
  );
}

function Switch({ on, disabled, onClick }: { on: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <button
      role="switch"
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
