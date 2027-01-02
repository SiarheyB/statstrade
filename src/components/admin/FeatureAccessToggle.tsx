"use client";

import { useEffect, useState } from "react";

// Переключатель ОДНОЙ фичи из /admin/features, встроенный прямо в её
// собственную админ-страницу — тот же приём, что AccessToggles в
// AdminForexConfig.tsx (forex): хранилище общее
// (FeatureConfig), просто управлять им удобнее рядом с остальными
// настройками раздела, а не искать среди несвязанных фич в общем списке.
// Соответствующий ключ должен быть добавлен в HIDDEN_HERE в AdminFeatures.tsx,
// чтобы не дублироваться в общем списке.

type Feature = { key: string; label: string; description: string; value: { enabled: boolean } };

// На странице контента два переключателя. Делим только текущую загрузку,
// при новом открытии страницы всегда берём свежие настройки.
let pending: Promise<Feature[]> | undefined;
function fetchFeatures(): Promise<Feature[]> {
  return pending ??= fetch("/api/admin/features")
    .then(async (res) => res.ok ? (await res.json()).features ?? [] : [])
    .finally(() => { pending = undefined; });
}

const englishFeatures: Record<string, { label: string; description: string }> = {
  news: {
    label: "Show news to users",
    description: "Turning this off hides news for everyone, stops RSS updates and returns an empty feed. Stored news is retained.",
  },
  econcal: {
    label: "Show the economic calendar to users",
    description: "Turning this off hides the calendar and its homepage widget, stops updates and disables reminders. Stored events are retained.",
  },
  orderflow: {
    label: "Order map",
    description: "Turning this off hides the map and its indicators for everyone, including administrators, and blocks its page and API. Collection continues.",
  },
  liqmap: {
    label: "Liquidation map",
    description: "Turning this off hides the map for everyone, including administrators, and blocks its page and API.",
  },
};

export default function FeatureAccessToggle({
  featureKey,
  compact = false,
  locale = "ru",
}: {
  featureKey: string;
  /** Без заголовка и без обёртки card — для встраивания в уже существующую
   *  карточку раздела (например, /admin/content), а не как отдельная секция. */
  compact?: boolean;
  locale?: "en" | "ru";
}) {
  const [failed, setFailed] = useState(false);
  const [feature, setFeature] = useState<Feature | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    fetchFeatures().then((rows) => {
      if (!active) return;
      const current = rows.find((f) => f.key === featureKey);
      setFeature(current ?? null);
      setFailed(!current);
    }).catch(() => {
      if (active) setFailed(true);
    });
    return () => { active = false; };
  }, [featureKey]);

  async function toggle(enabled: boolean) {
    setFailed(false);
    setBusy(true);
    try {
      const res = await fetch("/api/admin/features", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: featureKey, enabled }),
      });
      if (res.ok) {
        const rows: Feature[] = (await res.json()).features ?? [];
        setFeature(rows.find((f) => f.key === featureKey) ?? null);
      } else setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  const english = locale === "en" ? englishFeatures[featureKey] : undefined;
  const control = feature ? (
    <label className="flex items-start gap-3 cursor-pointer">
      <input
        type="checkbox"
        checked={feature.value.enabled}
        disabled={busy}
        onChange={(e) => toggle(e.target.checked)}
        className="accent-accent mt-1"
      />
      <span>
        <span className="block text-sm font-medium text-fg">{english?.label ?? feature.label}</span>
        <span className="block text-xs text-muted mt-0.5">{english?.description ?? feature.description}</span>
      </span>
    </label>
  ) : (
    <div className="text-xs text-faint">{locale === "en" ? "Loading…" : "Загрузка…"}</div>
  );

  const body = (
    <>
      {failed && <p role="alert" className="text-sm text-loss">{locale === "en" ? "Could not update access settings." : "Не удалось обновить настройки доступа."}</p>}
      {(feature || !failed) && control}
    </>
  );

  if (compact) {
    return <div className="mt-3 pt-3 border-t border-border">{body}</div>;
  }

  return (
    <section>
      <h2 className="text-lg font-medium">{locale === "en" ? "Section access" : "Доступ к разделу"}</h2>
      <div className="mt-4 card p-4 max-w-2xl">{body}</div>
    </section>
  );
}
