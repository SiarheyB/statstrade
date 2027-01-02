"use client";

import { useI18n } from "@/lib/i18n/provider";

import { useCallback, useEffect, useState } from "react";
import { Trash2, Plus, AlertTriangle } from "lucide-react";

// Внутренняя админ-панель — управление списком валютных пар
// forex-collector (без передеплоя) и ручная очистка истории свечей.
// Пишет в /api/admin/forex/config и /api/admin/forex/purge.

function requestError(en: boolean, status: number, message?: string) {
  if (!en) return `Ошибка: ${message ?? status}`;
  if (message?.startsWith("Формат пары") || message === "Не указана корректная пара") {
    return "Invalid symbol. Use EUR/USD for a currency pair or DOLLAR.IDX/USD for an index.";
  }
  if (status === 400) return "Invalid request. Check the symbol or date.";
  return `Request failed (HTTP ${status}).`;
}

type ConfigItem = { symbol: string; enabled: boolean; updatedAt: string };

// ─── Вкл/выкл раздела ───────────────────────────────────────────────────
//
// Хранится в общей таблице FeatureConfig (та же, что /admin/features) —
// это НЕ дублирующий источник данных, просто более удобный доступ рядом с
// остальными настройками форекса. Ключи: "forex" (общий выключатель, скрыт
// даже для админа + останавливает сбор данных в коллекторе) и
// "forexPublicAccess" (доступ для обычных пользователей, админ не затронут).

type AccessFeature = { key: "forex" | "forexPublicAccess"; label: string; description: string; value: { enabled: boolean } };

async function loadAccess(signal?: AbortSignal): Promise<AccessFeature[]> {
  const res = await fetch("/api/admin/features", { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const all: AccessFeature[] = (await res.json()).features ?? [];
  return all.filter((f) => f.key === "forex" || f.key === "forexPublicAccess");
}

function AccessToggles() {
  const en = useI18n().locale === "en";
  const [features, setFeatures] = useState<AccessFeature[]>([]);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void loadAccess(controller.signal).then((rows) => {
      if (!controller.signal.aborted) setFeatures(rows);
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, []);

  async function toggle(key: string, enabled: boolean) {
    setBusy(key);
    setFailed(false);
    try {
      const res = await fetch("/api/admin/features", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key, enabled }),
      });
      if (res.ok) setFeatures(await loadAccess());
      else setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      setBusy(null);
    }
  }

  const forex = features.find((f) => f.key === "forex");
  const forexPublicAccess = features.find((f) => f.key === "forexPublicAccess");

  return (
    <section>
      <h2 className="text-lg font-medium">{en ? "Section access" : "Доступ к разделу"}</h2>
      <p className="mt-1 text-sm text-muted">
        {en ? "These settings are also available under" : "Те же переключатели, что и в"} <a href="/admin/features" className="text-accent hover:underline">{en ? "Features" : "Функции"}</a>{en ? "." : " — просто продублированы здесь для удобства."}
      </p>
      <div className="mt-4 card p-4 max-w-2xl space-y-4">
        {[forex, forexPublicAccess].map((f) =>
          f ? (
            <label key={f.key} className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={f.value.enabled}
                disabled={busy === f.key}
                onChange={(e) => toggle(f.key, e.target.checked)}
                className="accent-accent mt-1"
              />
              <span>
                <span className="block text-sm font-medium text-fg">{en ? (f.key === "forex" ? "Forex" : "Access for regular users") : f.label}</span>
                <span className="block text-xs text-muted mt-0.5">{en
                    ? f.key === "forex"
                      ? "Enable the Forex section and data collection for currency pairs."
                      : "Allow regular users to view Forex. Administrators retain access when this is off."
                    : f.description}</span>
              </span>
            </label>
          ) : null,
        )}
        {failed && <div role="alert" className="text-sm text-loss">
          {en ? "Could not update access settings." : "Не удалось обновить настройки доступа."}
        </div>}
        {!failed && features.length === 0 && <div className="text-xs text-faint">{en ? "Loading…" : "Загрузка…"}</div>}
      </div>
    </section>
  );
}

function SymbolsConfig() {
  const en = useI18n().locale === "en";
  const [items, setItems] = useState<ConfigItem[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [envSymbols, setEnvSymbols] = useState<string[]>([]);
  const [newSymbol, setNewSymbol] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      const [cfgRes, statusRes] = await Promise.all([
        fetch("/api/admin/forex/config"),
        fetch("/api/admin/forex"),
      ]);
      if (!alive) return;
      if (!cfgRes.ok) throw new Error(`HTTP ${cfgRes.status}`);
      setItems((await cfgRes.json()).items ?? []);
      if (statusRes.ok) setEnvSymbols((await statusRes.json()).envSymbols ?? []);
    })().catch(() => { if (alive) setLoadFailed(true); });
    return () => {
      alive = false;
    };
  }, []);

  async function addSymbol() {
    const symbol = newSymbol.trim().toUpperCase();
    if (!symbol || busy) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/admin/forex/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ symbol }),
      });
      const d = await res.json();
      if (res.ok) {
        setItems(d.items ?? []);
        setLoadFailed(false);
        setNewSymbol("");
        setMsg(en ? "Pair added. The collector will subscribe and start loading history in about 60 seconds." : "Добавлено. Коллектор подключится и начнёт бэкафилл истории в течение ~60с.");
      } else {
        setMsg(requestError(en, res.status, d.error));
      }
    } catch {
      setMsg(en ? "Could not update currency pairs." : "Не удалось обновить валютные пары.");
    } finally {
      setBusy(false);
    }
  }

  async function toggleSymbol(symbol: string, enabled: boolean) {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/admin/forex/config", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ symbol, enabled }),
      });
      const d = await res.json();
      if (res.ok) setItems(d.items ?? []);
      else setMsg(requestError(en, res.status, d.error));
    } catch {
      setMsg(en ? "Could not update currency pairs." : "Не удалось обновить валютные пары.");
    } finally {
      setBusy(false);
    }
  }

  async function removeSymbol(symbol: string) {
    if (!confirm(en ? `Remove ${symbol} from the configuration? The collector will stop tracking it. Existing FxCandle history can be deleted separately below.` : `Удалить пару ${symbol} из конфигурации? Коллектор перестанет её собирать (уже записанная история в FxCandle останется — чистить отдельно ниже).`)) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch(`/api/admin/forex/config?symbol=${encodeURIComponent(symbol)}`, { method: "DELETE" });
      const d = await res.json();
      if (res.ok) setItems(d.items ?? []);
      else setMsg(requestError(en, res.status, d.error));
    } catch {
      setMsg(en ? "Could not update currency pairs." : "Не удалось обновить валютные пары.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section>
      <h2 className="text-lg font-medium">{en ? "Currency pairs" : "Валютные пары"}</h2>
      <p className="mt-1 text-sm text-muted">
        {en ? "The collector reloads this list about every 60 seconds. No redeployment is needed. If the list is empty, the collector uses the environment variable" : "Коллектор перечитывает этот список раз в ~60с — добавление/удаление пары не требует передеплоя. Если список ниже пуст, коллектор использует пары из ENV"} <code className="text-xs">FX_SYMBOLS</code> {en ? "default:" : "по умолчанию:"}{" "}
        <span className="text-fg">{envSymbols.join(", ") || "—"}</span>.
      </p>

      <div className="mt-4 card p-4 max-w-xl space-y-3">
        <div className="flex items-center gap-2">
          <input
            type="text"
            placeholder="EUR/USD"
            value={newSymbol}
            onChange={(e) => setNewSymbol(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && addSymbol()}
            className="input-base text-sm py-1.5 flex-1"
          />
          <button
            disabled={!newSymbol.trim() || busy}
            onClick={addSymbol}
            className="input-base text-sm py-1.5 px-3 inline-flex items-center gap-1.5 hover:border-border-strong disabled:opacity-40"
          >
            <Plus size={14} /> {en ? "Add" : "Добавить"}
          </button>
        </div>

        {loadFailed ? (
          <div role="alert" className="text-sm text-loss">
            {en ? "Could not load the pair list." : "Не удалось загрузить список пар."}
          </div>
        ) : items.length > 0 ? (
          <div className="divide-y divide-border/30">
            {items.map((it) => (
              <div key={it.symbol} className="flex items-center gap-3 py-2 text-sm">
                <label className="flex items-center gap-2 flex-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={it.enabled}
                    disabled={busy}
                    onChange={(e) => toggleSymbol(it.symbol, e.target.checked)}
                    className="accent-accent"
                  />
                  <span className={it.enabled ? "text-fg" : "text-faint line-through"}>{it.symbol}</span>
                </label>
                <button
                  disabled={busy}
                  aria-label={en ? `Remove ${it.symbol}` : `Удалить ${it.symbol}`}
                  onClick={() => removeSymbol(it.symbol)}
                  className="text-faint hover:text-loss p-1"
                  title={en ? "Remove" : "Удалить"}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div className="text-xs text-faint">{en ? "Configuration is empty. Using FX_SYMBOLS from the environment." : "Конфигурация пуста — используются пары из ENV FX_SYMBOLS."}</div>
        )}
        {msg && <div className="text-xs text-muted">{msg}</div>}
      </div>
    </section>
  );
}

function PurgeCandles() {
  const en = useI18n().locale === "en";
  const [rangeFailed, setRangeFailed] = useState(false);
  const [range, setRange] = useState<{ oldest: string | null; newest: string | null }>({ oldest: null, newest: null });
  const [before, setBefore] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/admin/forex/purge");
    if (res.ok) setRange(await res.json());
  }, []);
  useEffect(() => {
    let alive = true;
    (async () => {
      const res = await fetch("/api/admin/forex/purge");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (alive) setRange(await res.json());
    })().catch(() => { if (alive) setRangeFailed(true); });
    return () => {
      alive = false;
    };
  }, []);

  const presetMonths = (n: number): string | null => {
    if (!range.oldest) return null;
    const d = new Date(range.oldest);
    d.setMonth(d.getMonth() + n);
    return d.toISOString();
  };

  async function purge(beforeIso: string) {
    if (!beforeIso) return;
    const human = new Date(beforeIso).toLocaleString(en ? "en-US" : "ru-RU");
    if (!confirm(en ? `Delete all forex candles older than ${human}? This cannot be undone.` : `Удалить все свечи форекса старше ${human}? Действие необратимо.`)) return;
    setBusy(true);
    setResult(null);
    try {
      const res = await fetch("/api/admin/forex/purge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ before: beforeIso }),
      });
      const d = await res.json();
      if (res.ok) {
        setResult(en ? `Candles deleted: ${d.deleted}.` : `Удалено свечей: ${d.deleted}.`);
        await load();
      } else {
        setResult(requestError(en, res.status, d.error));
      }
    } catch {
      setResult(en ? "Could not update candle history." : "Не удалось обновить историю свечей.");
    } finally {
      setBusy(false);
    }
  }

  const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString(en ? "en-US" : "ru-RU") : "—");

  return (
    <section>
      <h2 className="text-lg font-medium">{en ? "Delete candle history" : "Очистка истории свечей"}</h2>
      <p className="mt-1 text-sm text-muted">
        {en ? "Automatic cleanup follows" : "Автоочистка уже идёт по"} <code className="text-xs">FX_CANDLE_RETENTION_DAYS</code> {en ? "(365 days by default). You can delete data earlier, for example after changing providers." : "(по умолчанию 365 дней). Здесь можно почистить раньше срока вручную (например, после смены источника данных)."}
      </p>
      <div className="mt-2 text-xs text-faint">
        {rangeFailed && <div role="alert" className="text-loss">{en ? "Could not load the date range." : "Не удалось загрузить диапазон дат."}</div>}
        {en ? "Stored data from" : "Данные в БД: с"} <b className="text-fg">{fmt(range.oldest)}</b> {en ? "to" : "по"} <b className="text-fg">{fmt(range.newest)}</b>
      </div>

      <div className="mt-4 card p-4 max-w-xl space-y-3">
        <div className="flex flex-wrap gap-2">
          {([[en ? "first month" : "первый месяц", 1], [en ? "first 3 months" : "первые 3 месяца", 3], [en ? "first 6 months" : "первые 6 месяцев", 6]] as const).map(([label, n]) => {
            const iso = presetMonths(n);
            return (
              <button
                key={n}
                disabled={!iso || busy}
                onClick={() => iso && purge(iso)}
                className="input-base text-sm py-1.5 px-3 hover:border-border-strong disabled:opacity-40"
              >
                {en ? "Delete" : "Удалить"} {label}
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted">{en ? "or before:" : "или до даты:"}</span>
          <input
            type="datetime-local"
            className="input-base text-sm py-1.5"
            value={before}
            onChange={(e) => setBefore(e.target.value)}
          />
          <button
            disabled={!before || busy}
            onClick={() => before && purge(new Date(before).toISOString())}
            className="input-base text-sm py-1.5 px-3 inline-flex items-center gap-1.5 text-loss border-loss/40 hover:border-loss disabled:opacity-40"
          >
            <AlertTriangle size={14} /> {en ? "Delete" : "Удалить"}
          </button>
        </div>
        {result && <div className="text-xs text-muted">{result}</div>}
      </div>
    </section>
  );
}

export default function AdminForexConfig() {
  return (
    <div className="mt-8 space-y-8">
      <AccessToggles />
      <SymbolsConfig />
      <PurgeCandles />
    </div>
  );
}
