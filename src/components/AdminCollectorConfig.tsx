"use client";

import { useCallback, useEffect, useState } from "react";
import { Save, Trash2, Plus, AlertTriangle } from "lucide-react";
import { Select } from "@/components/Select";

// Внутренняя админ-панель (RU) — пороги «только крупные лимитки» и ручная
// очистка истории карты ордеров. Пишет в /api/admin/collector/config и /purge.

type Market = "spot" | "futures";
type Item = { symbol: string; market: Market; minCoins: number; collectAll?: boolean; compactDefault?: boolean; updatedAt?: string };

const baseAsset = (s: string) => s.toUpperCase().replace(/(USDT|USDC|BUSD|USD|FDUSD)$/i, "") || s;

export default function AdminCollectorConfig() {
  const [items, setItems] = useState<Item[]>([]);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/admin/collector/config");
    if (res.ok) setItems((await res.json()).items ?? []);
  }, []);
  useEffect(() => {
    let alive = true;
    (async () => {
      const res = await fetch("/api/admin/collector/config");
      if (res.ok && alive) setItems((await res.json()).items ?? []);
    })();
    return () => {
      alive = false;
    };
  }, []);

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
        setMsg("Сохранено. Коллектор подхватит в течение ~30с.");
      } else {
        setMsg(`Ошибка: ${(await res.json()).error ?? res.status}`);
      }
    } finally {
      setSaving(false);
    }
  }

  async function removeRow(symbol: string, market: Market) {
    if (symbol) {
      await fetch(
        `/api/admin/collector/config?symbol=${encodeURIComponent(symbol)}&market=${market}`,
        { method: "DELETE" },
      );
    }
    await load();
  }

  return (
    <div className="mt-8 space-y-8">
      {/* Пороги «только крупные лимитки» */}
      <section>
        <h2 className="text-lg font-medium">Пороги «только крупные лимитки»</h2>
        <p className="mt-1 text-sm text-muted">
          Коллектор записывает уровень стакана, только если суммарный размер (bid+ask) на этой цене
          не меньше порога — в монетах базового актива. Больше порог → меньше данных и нагрузки на диск.
          Коллектор перечитывает настройки каждые 30&nbsp;с.
          {items.some(x => x.compactDefault) && (
            <span className="block mt-1">
              В строках «Авто» Binance со сжатием сохраняет все размеры. Для остальных потоков действует указанный порог.
              Измените значение, чтобы задать общий порог вручную.
            </span>
          )}
        </p>
        <div className="mt-4 card p-4 max-w-2xl">
          <div className="grid grid-cols-[1fr_110px_1fr_90px_auto] gap-2 text-xs text-faint mb-1">
            <span>Символ</span>
            <span>Рынок</span>
            <span>Мин. размер (монет)</span>
            <span>Все</span>
            <span />
          </div>
          {items.map((it, i) => (
            <div key={i} className="grid grid-cols-[1fr_110px_1fr_90px_auto] gap-2 items-center mb-2">
              <input
                className="input-base text-sm py-1.5 uppercase"
                value={it.symbol}
                placeholder="BTCUSDT"
                onChange={(e) => setRow(i, { symbol: e.target.value })}
              />
              <Select
                className="input-base text-sm py-1.5"
                value={it.market}
                onChange={(e) => setRow(i, { market: e.target.value as Market })}
              >
                <option value="spot">Спот</option>
                <option value="futures">Фьючерсы</option>
              </Select>
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  min={0}
                  step="any"
                  disabled={!!it.collectAll}
                  className="input-base text-sm py-1.5 w-full disabled:opacity-40"
                  value={it.minCoins}
                  onChange={(e) => setRow(i, { minCoins: Number(e.target.value) })}
                />
                <span className="text-xs text-faint w-10 shrink-0">{it.symbol ? baseAsset(it.symbol) : ""}</span>
              </div>
              <label
                className="inline-flex items-center gap-1.5 text-xs text-muted cursor-pointer select-none"
                title="Отбирать все лимитки без порога. Внимание: объём данных на диске сильно вырастет."
              >
                <input
                  type="checkbox"
                  className="accent-[var(--color-accent)]"
                  checked={!!it.collectAll}
                  onChange={(e) => setRow(i, { collectAll: e.target.checked })}
                />
                {it.compactDefault ? "Авто" : "все"}
              </label>
              <button
                onClick={() => removeRow(it.symbol.trim().toUpperCase(), it.market)}
                className="input-base p-1.5 text-muted hover:text-loss"
                title="Удалить (вернётся к дефолту коллектора)"
              >
                <Trash2 size={14} />
              </button>
            </div>
          ))}
          <div className="flex items-center gap-2 mt-3">
            <button onClick={addRow} className="input-base text-sm py-1.5 px-3 inline-flex items-center gap-1.5 hover:border-border-strong">
              <Plus size={14} /> Символ
            </button>
            <button
              onClick={save}
              disabled={saving}
              className="input-base text-sm py-1.5 px-3 inline-flex items-center gap-1.5 text-accent border-accent/40 hover:border-accent disabled:opacity-50"
            >
              <Save size={14} /> Сохранить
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

function PurgeCandles() {
  const [range, setRange] = useState<{ oldest: string | null; newest: string | null }>({ oldest: null, newest: null });
  const [before, setBefore] = useState("");
  const [busy, setBusy] = useState(false);
  const [truncating, setTruncating] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/admin/collector/purge-candles");
    if (res.ok) setRange(await res.json());
  }, []);
  useEffect(() => {
    let alive = true;
    (async () => {
      const res = await fetch("/api/admin/collector/purge-candles");
      if (res.ok && alive) setRange(await res.json());
    })();
    return () => {
      alive = false;
    };
  }, []);

  // Пресеты: «первые N месяцев» = удалить всё старше (самая старая дата + N мес.).
  const presetMonths = (n: number): string | null => {
    if (!range.oldest) return null;
    const d = new Date(range.oldest);
    d.setMonth(d.getMonth() + n);
    return d.toISOString();
  };

  async function truncateAll() {
    if (!confirm(`Полностью очистить таблицу свечей (OHLCV)? Коллектор заново заполнит историю из Binance. Действие необратимо.`)) return;
    setTruncating(true);
    setResult(null);
    try {
      const res = await fetch("/api/admin/collector/purge-candles/truncate", { method: "POST" });
      const d = await res.json();
      if (res.ok) {
        setResult(
          "Таблица ObCandle полностью очищена. При открытии графика видимое окно подгрузится сразу " +
          "(бэкенд сам подтянет его с Binance). Полная глубина истории (CANDLE_RETENTION_DAYS) добэкафиллится " +
          "коллектором в фоне — для мелких таймфреймов (5m/15m) это может занять от десятков минут до пары часов, " +
          "не ~1 минуту: Binance отдаёт максимум 1500 свечей за запрос.",
        );
        await load();
      } else {
        setResult(`Ошибка: ${d.error ?? res.status}`);
      }
    } finally {
      setTruncating(false);
    }
  }

  async function purge(beforeIso: string) {
    if (!beforeIso) return;
    const human = new Date(beforeIso).toLocaleString("ru-RU");
    if (!confirm(`Удалить все свечи (OHLCV) старше ${human}? Действие необратимо.`)) return;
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
        setResult(`Удалено свечей: ${d.deleted}. Коллектор заново заполнит историю.`);
        await load();
      } else {
        setResult(`Ошибка: ${d.error ?? res.status}`);
      }
    } finally {
      setBusy(false);
    }
  }

  const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString("ru-RU") : "—");

  return (
    <section>
      <h2 className="text-lg font-medium">Очистка свечей (OHLCV)</h2>
      <p className="mt-1 text-sm text-muted">
        Свечи хранятся в таблице ObCandle — сюда пишет коллектор из Binance klines API.
        Автоочистки нет; удалённые свечи коллектор заново заполнит фоном (глубина — параметр
        CANDLE_RETENTION_DAYS). Для мелких таймфреймов (5m/15m) полное заполнение может занять
        от десятков минут до пары часов — Binance отдаёт максимум 1500 свечей за один запрос.
      </p>
      <div className="mt-2 text-xs text-faint">
        Свечи в БД: с <b className="text-fg">{fmt(range.oldest)}</b> по <b className="text-fg">{fmt(range.newest)}</b>
      </div>

      <div className="mt-4 card p-4 max-w-xl space-y-3">
        <div className="flex flex-wrap gap-2">
          {([["первый месяц", 1], ["первые 3 месяца", 3], ["первые 6 месяцев", 6], ["первый год", 12]] as const).map(
            ([label, n]) => {
              const iso = presetMonths(n);
              return (
                <button
                  key={n}
                  disabled={!iso || busy}
                  onClick={() => iso && purge(iso)}
                  className="input-base text-sm py-1.5 px-3 hover:border-border-strong disabled:opacity-40"
                >
                  Удалить {label}
                </button>
              );
            },
          )}
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted">или до даты:</span>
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
            <AlertTriangle size={14} /> Удалить
          </button>
        </div>
        <hr className="border-border" />
        <div className="flex items-center justify-between pt-1">
          <div className="text-xs text-muted max-w-md">
            Полная очистка удалит <b>все</b> свечи. Видимое окно графика подгрузится сразу
            при следующем открытии, но полная глубина истории добэкафиллится коллектором
            в фоне — для мелких таймфреймов (5m/15m) это может занять от десятков минут
            до пары часов, не ~1 минуту.
          </div>
          <button
            disabled={busy || truncating}
            onClick={truncateAll}
            className="input-base text-sm py-1.5 px-3 inline-flex items-center gap-1.5 text-loss border-loss/40 hover:border-loss font-medium disabled:opacity-40"
          >
            <Trash2 size={14} /> Полная очистка
          </button>
        </div>
        {result && <div className="text-xs text-muted">{result}</div>}
      </div>
    </section>
  );
}
function PurgeHistory() {
  const [range, setRange] = useState<{ oldest: string | null; newest: string | null }>({ oldest: null, newest: null });
  const [before, setBefore] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/admin/collector/purge");
    if (res.ok) setRange(await res.json());
  }, []);
  useEffect(() => {
    let alive = true;
    (async () => {
      const res = await fetch("/api/admin/collector/purge");
      if (res.ok && alive) setRange(await res.json());
    })();
    return () => {
      alive = false;
    };
  }, []);

  // Пресеты: «первые N месяцев» = удалить всё старше (самая старая дата + N мес.).
  const presetMonths = (n: number): string | null => {
    if (!range.oldest) return null;
    const d = new Date(range.oldest);
    d.setMonth(d.getMonth() + n);
    return d.toISOString();
  };

  async function purge(beforeIso: string) {
    if (!beforeIso) return;
    const human = new Date(beforeIso).toLocaleString("ru-RU");
    if (!confirm(`Удалить историю карты ордеров, включая глубину Z-score, старше ${human}? Действие необратимо.`)) return;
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
        setResult(`Удалено строк: ${d.total}. `);
        await load();
      } else {
        setResult(`Ошибка: ${d.error ?? res.status}`);
      }
    } finally {
      setBusy(false);
    }
  }

  const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString("ru-RU") : "—");

  return (
    <section>
      <h2 className="text-lg font-medium">Очистка истории карты ордеров</h2>
      <p className="mt-1 text-sm text-muted">
        Очистка затрагивает снимки стакана, сделки, футпринт, крупные сделки, минутные агрегаты стакана
        и глубину Z-score. Коллектор автоматически хранит глубину за последние 10 дней. Свечи очищаются отдельно.
      </p>
      <div className="mt-2 text-xs text-faint">
        Данные в БД: с <b className="text-fg">{fmt(range.oldest)}</b> по <b className="text-fg">{fmt(range.newest)}</b>
      </div>

      <div className="mt-4 card p-4 max-w-xl space-y-3">
        <div className="flex flex-wrap gap-2">
          {([["первый месяц", 1], ["первые 3 месяца", 3], ["первые 6 месяцев", 6], ["первый год", 12]] as const).map(
            ([label, n]) => {
              const iso = presetMonths(n);
              return (
                <button
                  key={n}
                  disabled={!iso || busy}
                  onClick={() => iso && purge(iso)}
                  className="input-base text-sm py-1.5 px-3 hover:border-border-strong disabled:opacity-40"
                >
                  Удалить {label}
                </button>
              );
            },
          )}
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted">или до даты:</span>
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
            <AlertTriangle size={14} /> Удалить
          </button>
        </div>
        {result && <div className="text-xs text-muted">{result}</div>}
      </div>
    </section>
  );
}
