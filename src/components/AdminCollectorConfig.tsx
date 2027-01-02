"use client";

import { useI18n } from "@/lib/i18n/provider";
import { useCallback, useEffect, useState } from "react";
import { Save, Trash2, Plus, AlertTriangle } from "lucide-react";
import { Select } from "@/components/Select";

// Внутренняя админ-панель — пороги «только крупные лимитки» и ручная
// очистка истории карты ордеров. Пишет в /api/admin/collector/config и /purge.

type Market = "spot" | "futures";
type Item = { symbol: string; market: Market; minCoins: number; collectAll?: boolean; compactDefault?: boolean; updatedAt?: string };

const baseAsset = (s: string) => s.toUpperCase().replace(/(USDT|USDC|BUSD|USD|FDUSD)$/i, "") || s;

export default function AdminCollectorConfig() {
  const en = useI18n().locale === "en";
  const [items, setItems] = useState<Item[]>([]);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const [unavailable, setUnavailable] = useState(false);
  const load = useCallback((signal?: AbortSignal) => {
    return fetch("/api/admin/collector/config", { signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status));
        const data = await res.json();
        if (signal?.aborted) return;
        setItems(data.items ?? []);
        setUnavailable(false);
      })
      .catch(() => {
        if (!signal?.aborted) setUnavailable(true);
      });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const setRow = (i: number, patch: Partial<Item>) =>
    setItems((xs) => xs.map((x, j) => (j === i ? { ...x, ...patch, compactDefault: false } : x)));
  const addRow = () => setItems((xs) => [...xs, { symbol: "", market: "spot", minCoins: 0, collectAll: false }]);

  async function save() {
    setSaving(true);
    setMsg(null);
    try {
      const payload = {
        items: items
          .filter((x) => !x.compactDefault && x.symbol.trim() && (x.collectAll || x.minCoins > 0))
          .map((x) => ({
            symbol: x.symbol.trim().toUpperCase(),
            market: x.market,
            collectAll: !!x.collectAll,
            minCoins: Number(x.minCoins) || 0,
          })),
      };
      const res = await fetch("/api/admin/collector/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        setItems((await res.json()).items ?? []);
        setMsg(en ? "Saved. The collector will apply the changes within about 30 seconds." : "Сохранено. Коллектор подхватит в течение ~30с.");
      } else {
        setMsg(en ? `Could not save settings (HTTP ${res.status}).` : `Ошибка: ${(await res.json()).error ?? res.status}`);
      }
    } catch {
      setMsg(en ? "Could not save settings. Check your connection." : "Не удалось сохранить настройки. Проверьте соединение.");
    } finally {
      setSaving(false);
    }
  }

  async function removeRow(symbol: string, market: Market) {
    if (symbol) {
      try {
        const res = await fetch(
          `/api/admin/collector/config?symbol=${encodeURIComponent(symbol)}&market=${market}`,
          { method: "DELETE" },
        );
        if (!res.ok) throw new Error(String(res.status));
      } catch {
        setMsg(en ? "Could not remove the threshold." : "Не удалось удалить порог.");
        return;
      }
    }
    await load();
  }

  if (unavailable) return <p role="alert" className="text-sm text-loss">{en ? "Could not load collector settings." : "Не удалось загрузить настройки коллектора."}</p>;

  return (
    <div className="mt-8 space-y-8">
      {/* Пороги «только крупные лимитки» */}
      <section>
        <h2 className="text-lg font-medium">{en ? "Thresholds for large limit orders" : "Пороги «только крупные лимитки»"}</h2>
        <p className="mt-1 text-sm text-muted">
          {en ? "The collector records a price level when the combined bid and ask size reaches this threshold in base asset units. A higher threshold reduces disk usage. The collector checks for changes every 30 seconds."
          : "Коллектор записывает уровень стакана, только если суммарный размер (bid+ask) на этой цене не меньше порога — в монетах базового актива. Больше порог → меньше данных и нагрузки на диск. Коллектор перечитывает настройки каждые 30 с."}
          {items.some(x => x.compactDefault) && (
            <span className="block mt-1">
              {en ? "For Auto rows, compressed Binance feeds retain all sizes. Other feeds use the displayed threshold. Edit the value to set a common threshold."
              : "В строках «Авто» Binance со сжатием сохраняет все размеры. Для остальных потоков действует указанный порог. Измените значение, чтобы задать общий порог вручную."}
            </span>
          )}
        </p>
        <div className="mt-4 card p-4 max-w-2xl">
          <div className="hidden lg:grid lg:grid-cols-[1fr_110px_1fr_90px_auto] gap-2 text-xs text-faint mb-1">
            <span>{en ? "Symbol" : "Символ"}</span>
            <span>{en ? "Market" : "Рынок"}</span>
            <span>{en ? "Minimum size (coins)" : "Мин. размер (монет)"}</span>
            <span>{en ? "All" : "Все"}</span>
            <span />
          </div>
          {items.map((it, i) => (
            <div key={i} className="grid grid-cols-2 lg:grid-cols-[1fr_110px_1fr_90px_auto] gap-2 items-center mb-2 max-lg:border-b max-lg:border-border max-lg:pb-3">
              <input
                className="input-base text-sm py-1.5 uppercase min-w-0 w-full"
                aria-label={en ? "Symbol" : "Символ"}
                value={it.symbol}
                placeholder="BTCUSDT"
                onChange={(e) => setRow(i, { symbol: e.target.value })}
              />
              <Select
                className="input-base text-sm py-1.5 w-full"
                title={en ? "Market" : "Рынок"}
                value={it.market}
                onChange={(e) => setRow(i, { market: e.target.value as Market })}
              >
                <option value="spot">{en ? "Spot" : "Спот"}</option>
                <option value="futures">{en ? "Futures" : "Фьючерсы"}</option>
              </Select>
              <div className="flex min-w-0 items-center gap-1.5 max-lg:col-span-2">
                <span className="text-xs text-muted lg:hidden">{en ? "Min." : "Мин."}</span>
                <input
                  aria-label={en ? "Minimum size (coins)" : "Мин. размер (монет)"}
                  type="number"
                  min={0}
                  step="any"
                  disabled={!!it.collectAll}
                  className="input-base text-sm py-1.5 min-w-0 w-full disabled:opacity-40"
                  value={it.minCoins}
                  onChange={(e) => setRow(i, { minCoins: Number(e.target.value) })}
                />
                <span className="text-xs text-faint w-10 shrink-0">{it.symbol ? baseAsset(it.symbol) : ""}</span>
              </div>
              <label
                className="inline-flex items-center gap-1.5 text-xs text-muted cursor-pointer select-none"
                title={en ? "Record every limit order. This can increase disk usage significantly." : "Отбирать все лимитки без порога. Внимание: объём данных на диске сильно вырастет."}
              >
                <input
                  type="checkbox"
                  className="accent-[var(--color-accent)]"
                  checked={!!it.collectAll}
                  onChange={(e) => setRow(i, { collectAll: e.target.checked })}
                />
                {it.compactDefault ? (en ? "Auto" : "Авто") : (en ? "all" : "все")}
              </label>
              <button
                onClick={() => removeRow(it.symbol.trim().toUpperCase(), it.market)}
                className="input-base p-1.5 text-muted hover:text-loss justify-self-end"
                title={en ? "Remove and restore collector defaults" : "Удалить (вернётся к дефолту коллектора)"}
              >
                <Trash2 size={14} />
              </button>
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-2 mt-3">
            <button onClick={addRow} className="input-base text-sm py-1.5 px-3 inline-flex items-center gap-1.5 hover:border-border-strong">
              <Plus size={14} /> {en ? "Symbol" : "Символ"}
            </button>
            <button
              onClick={save}
              disabled={saving}
              className="input-base text-sm py-1.5 px-3 inline-flex items-center gap-1.5 text-accent border-accent/40 hover:border-accent disabled:opacity-50"
            >
              <Save size={14} /> {en ? "Save" : "Сохранить"}
            </button>
            {msg && <span className="text-xs text-muted">{msg}</span>}
          </div>
        </div>
      </section>

      <PurgeHistory />
      <PurgeCandles />
    </div>
  );
}

function purgePeriods(en: boolean) {
  return [
    [en ? "first month" : "первый месяц", 1],
    [en ? "first 3 months" : "первые 3 месяца", 3],
    [en ? "first 6 months" : "первые 6 месяцев", 6],
    [en ? "first year" : "первый год", 12],
  ] as const;
}

function PurgeCandles() {
  const en = useI18n().locale === "en";
  const [range, setRange] = useState<{ oldest: string | null; newest: string | null }>({ oldest: null, newest: null });
  const [before, setBefore] = useState("");
  const [busy, setBusy] = useState(false);
  const [truncating, setTruncating] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  const [unavailable, setUnavailable] = useState(false);
  const load = useCallback((signal?: AbortSignal) => {
    return fetch("/api/admin/collector/purge-candles", { signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status));
        const data = await res.json();
        if (signal?.aborted) return;
        setRange(data);
        setUnavailable(false);
      })
      .catch(() => {
        if (!signal?.aborted) setUnavailable(true);
      });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  // Пресеты: «первые N месяцев» = удалить всё старше (самая старая дата + N мес.).
  const presetMonths = (n: number): string | null => {
    if (!range.oldest) return null;
    const d = new Date(range.oldest);
    d.setMonth(d.getMonth() + n);
    return d.toISOString();
  };

  async function truncateAll() {
    if (!confirm(en ? "Delete all OHLCV candles? The collector will reload history from Binance. This cannot be undone." : `Полностью очистить таблицу свечей (OHLCV)? Коллектор заново заполнит историю из Binance. Действие необратимо.`)) return;
    setTruncating(true);
    setResult(null);
    try {
      const res = await fetch("/api/admin/collector/purge-candles/truncate", { method: "POST" });
      const d = await res.json();
      if (res.ok) {
        setResult(
          en ? "ObCandle cleared. The chart will fetch the visible range from Binance when opened. The collector restores the full history in the background. For 5m and 15m candles this may take tens of minutes to a few hours."
          : "Таблица ObCandle полностью очищена. При открытии графика видимое окно подгрузится сразу " +
          "(бэкенд сам подтянет его с Binance). Полная глубина истории (CANDLE_RETENTION_DAYS) добэкафиллится " +
          "коллектором в фоне — для мелких таймфреймов (5m/15m) это может занять от десятков минут до пары часов, " +
          "не ~1 минуту: Binance отдаёт максимум 1500 свечей за запрос.",
        );
        await load();
      } else {
        setResult(en ? `Could not delete the data (HTTP ${res.status}).` : `Ошибка: ${d.error ?? res.status}`);
      }
    } catch {
      setResult(en ? "Could not confirm deletion. Refresh before retrying." : "Не удалось подтвердить удаление. Обновите страницу перед повтором.");
    } finally {
      setTruncating(false);
    }
  }

  async function purge(beforeIso: string) {
    if (!beforeIso) return;
    const human = new Date(beforeIso).toLocaleString(en ? "en-US" : "ru-RU");
    if (!confirm(en ? `Delete all OHLCV candles before ${human}? This cannot be undone.` : `Удалить все свечи (OHLCV) старше ${human}? Действие необратимо.`)) return;
    setBusy(true);
    setResult(null);
    try {
      const res = await fetch("/api/admin/collector/purge-candles", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ before: beforeIso }),
      });
      const d = await res.json();
      if (res.ok) {
        setResult(en ? `Candles deleted: ${d.deleted}. The collector will reload history.` : `Удалено свечей: ${d.deleted}. Коллектор заново заполнит историю.`);
        await load();
      } else {
        setResult(en ? `Could not delete the data (HTTP ${res.status}).` : `Ошибка: ${d.error ?? res.status}`);
      }
    } catch {
      setResult(en ? "Could not confirm deletion. Refresh before retrying." : "Не удалось подтвердить удаление. Обновите страницу перед повтором.");
    } finally {
      setBusy(false);
    }
  }

  const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString(en ? "en-US" : "ru-RU") : "—");

  if (unavailable) return <p role="alert" className="text-sm text-loss">{en ? "Could not load the date range." : "Не удалось загрузить период хранения."}</p>;

  return (
    <section>
      <h2 className="text-lg font-medium">{en ? "Delete candles (OHLCV)" : "Очистка свечей (OHLCV)"}</h2>
      <p className="mt-1 text-sm text-muted">
        {en ? "The collector stores Binance candles in ObCandle. There is no automatic cleanup. Deleted history is restored in the background according to CANDLE_RETENTION_DAYS. For 5m and 15m candles this can take tens of minutes to a few hours because Binance returns at most 1,500 candles per request."
          : "Свечи хранятся в таблице ObCandle — сюда пишет коллектор из Binance klines API. Автоочистки нет; удалённые свечи коллектор заново заполнит фоном (глубина — параметр CANDLE_RETENTION_DAYS). Для мелких таймфреймов (5m/15m) полное заполнение может занять от десятков минут до пары часов — Binance отдаёт максимум 1500 свечей за один запрос."}
      </p>
      <div className="mt-2 text-xs text-faint">
        {en ? "Candles in database from" : "Свечи в БД: с"} <b className="text-fg">{fmt(range.oldest)}</b> {en ? "to" : "по"} <b className="text-fg">{fmt(range.newest)}</b>
      </div>

      <div className="mt-4 card p-4 max-w-xl space-y-3">
        <div className="flex flex-wrap gap-2">
          {purgePeriods(en).map(
            ([label, n]) => {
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
            },
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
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
        <hr className="border-border" />
        <div className="flex flex-wrap gap-2 items-center justify-between pt-1">
          <div className="text-xs text-muted max-w-md">
            {en ? (
              <>This will delete <b>all</b> candles. The next chart load restores the visible range. Full history for 5m and 15m candles may take tens of minutes to a few hours to restore.</>
            ) : (
              <>Полная очистка удалит <b>все</b> свечи. Видимое окно графика подгрузится сразу при следующем открытии, но полная глубина истории добэкафиллится коллектором в фоне — для мелких таймфреймов (5m/15m) это может занять от десятков минут до пары часов, не ~1 минуту.</>
            )}
          </div>
          <button
            disabled={busy || truncating}
            onClick={truncateAll}
            className="input-base text-sm py-1.5 px-3 inline-flex items-center gap-1.5 text-loss border-loss/40 hover:border-loss font-medium disabled:opacity-40"
          >
            <Trash2 size={14} /> {en ? "Delete all candles" : "Полная очистка"}
          </button>
        </div>
        {result && <div className="text-xs text-muted">{result}</div>}
      </div>
    </section>
  );
}
function PurgeHistory() {
  const en = useI18n().locale === "en";
  const [range, setRange] = useState<{ oldest: string | null; newest: string | null }>({ oldest: null, newest: null });
  const [before, setBefore] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  const [unavailable, setUnavailable] = useState(false);
  const load = useCallback((signal?: AbortSignal) => {
    return fetch("/api/admin/collector/purge", { signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status));
        const data = await res.json();
        if (signal?.aborted) return;
        setRange(data);
        setUnavailable(false);
      })
      .catch(() => {
        if (!signal?.aborted) setUnavailable(true);
      });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  // Пресеты: «первые N месяцев» = удалить всё старше (самая старая дата + N мес.).
  const presetMonths = (n: number): string | null => {
    if (!range.oldest) return null;
    const d = new Date(range.oldest);
    d.setMonth(d.getMonth() + n);
    return d.toISOString();
  };

  async function purge(beforeIso: string) {
    if (!beforeIso) return;
    const human = new Date(beforeIso).toLocaleString(en ? "en-US" : "ru-RU");
    if (!confirm(en ? `Delete order map history, including Z-score depth, before ${human}? This cannot be undone.` : `Удалить историю карты ордеров, включая глубину Z-score, старше ${human}? Действие необратимо.`)) return;
    setBusy(true);
    setResult(null);
    try {
      const res = await fetch("/api/admin/collector/purge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ before: beforeIso }),
      });
      const d = await res.json();
      if (res.ok) {
        setResult(en ? `Rows deleted: ${d.total}.` : `Удалено строк: ${d.total}. `);
        await load();
      } else {
        setResult(en ? `Could not delete the data (HTTP ${res.status}).` : `Ошибка: ${d.error ?? res.status}`);
      }
    } catch {
      setResult(en ? "Could not confirm deletion. Refresh before retrying." : "Не удалось подтвердить удаление. Обновите страницу перед повтором.");
    } finally {
      setBusy(false);
    }
  }

  const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString(en ? "en-US" : "ru-RU") : "—");

  if (unavailable) return <p role="alert" className="text-sm text-loss">{en ? "Could not load the date range." : "Не удалось загрузить период хранения."}</p>;

  return (
    <section>
      <h2 className="text-lg font-medium">{en ? "Delete order map history" : "Очистка истории карты ордеров"}</h2>
      <p className="mt-1 text-sm text-muted">
        {en ? "This removes order book snapshots, trades, footprints, large trades, minute aggregates and Z-score depth. The collector keeps 10 days of depth data. Delete candles separately."
          : "Очистка затрагивает снимки стакана, сделки, футпринт, крупные сделки, минутные агрегаты стакана и глубину Z-score. Коллектор автоматически хранит глубину за последние 10 дней. Свечи очищаются отдельно."}
      </p>
      <div className="mt-2 text-xs text-faint">
        {en ? "Data in database from" : "Данные в БД: с"} <b className="text-fg">{fmt(range.oldest)}</b> {en ? "to" : "по"} <b className="text-fg">{fmt(range.newest)}</b>
      </div>

      <div className="mt-4 card p-4 max-w-xl space-y-3">
        <div className="flex flex-wrap gap-2">
          {purgePeriods(en).map(
            ([label, n]) => {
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
            },
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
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
