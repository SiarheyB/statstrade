"use client";

import { useI18n } from "@/lib/i18n/provider";

import { useCallback, useEffect, useRef, useState } from "react";
import { CircleCheck, CircleX, AlertTriangle, Wifi, WifiOff, HelpCircle, CalendarClock } from "lucide-react";
import clsx from "clsx";
import { isForexMarketClosed } from "@/lib/forexMarket";

function collectorError(message: string | undefined, en: boolean) {
  if (!message || !en) return message;
  if (message === "FX_COLLECTOR_URL не задан") return "FX_COLLECTOR_URL is not set";
  return message.replace("forex-collector ответил", "forex-collector returned HTTP");
}

function Hint({ text }: { text: string }) {
  return (
    <span title={text} className="inline-flex cursor-help">
      <HelpCircle size={12} className="text-faint shrink-0" />
    </span>
  );
}

// Раздел «Форекс» админ-панели. Опрашивает /api/admin/forex раз в несколько
// секунд: статус forex-collector (три источника — Finnhub WS, Twelve Data,
// Dukascopy) и факт записи в FxCandle по каждой паре/таймфрейму.

const POLL_MS = 5000;
// Свежесть свечи таймфрейма X считается нормальной, если last_t не старше
// 3×длины свечи (запас на паузы рынка/сети) — иначе помечаем как отставание.
const INTERVAL_MS: Record<string, number> = {
  "1m": 60_000,
  "5m": 5 * 60_000,
  "15m": 15 * 60_000,
  "1h": 60 * 60_000,
  "4h": 4 * 60 * 60_000,
  "1d": 24 * 60 * 60_000,
  "1w": 7 * 24 * 60 * 60_000,
};

type SourceError = { at: string; symbol?: string; interval?: string; message: string };
type HealthData = {
  healthy: boolean;
  uptimeMs: number;
  instruments: number;
  symbols?: string[];
  backfillDone: boolean;
  // Роль источников поменялась: основной — Dukascopy, Finnhub стал резервом.
  // Поля необязательные — коллектор старой версии их не отдаёт.
  primarySource?: string;
  fallbackActive?: boolean;
  ws: { apiKeySet?: boolean; role?: string; active?: boolean; connected: boolean; reconnects: number; totalTrades: number; lastTradeAt: string | null };
  twelveData: { enabled?: boolean; apiKeySet: boolean; totalCalls: number; fallbackIntervalSec: number };
  // Появился вместе с золотом: металлы и история 1m идут из Dukascopy, ключа
  // он не требует (см. collector/forex/dukascopy.mjs). У коллекторов старой
  // версии этого блока в /health нет — отсюда необязательность.
  dukascopy?: {
    symbols: string[];
    pollSec: number;
    totalCalls: number;
    errors: number;
    failStreak?: number;
    lastOkAt: string | null;
    lastError?: SourceError | null;
  };
  // Тиковый опрос: из тиков собирается текущая (ещё не закрытая) минутка.
  // У коллекторов старой версии блока нет.
  ticks?: {
    pollSec: number;
    limit: number;
    totalCalls: number;
    errors: number;
    lastOkAt: string | null;
    lastError?: SourceError | null;
  };
  errors: number;
  lastWriteOkAt: string | null;
  exchange: string;
};
type Health = { ok: boolean; data?: HealthData; error?: string };
type CandleCell = { count: number; lastT: string | null; oldestT: string | null };
type Payload = {
  now: string;
  health: Health;
  symbols: string[];
  intervals: readonly string[];
  bySymbol: Record<string, Record<string, CandleCell>>;
  config: { symbol: string; enabled: boolean; updatedAt: string }[];
  envSymbols: string[];
};

function fmtUptime(ms: number, en: boolean): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return en ? `${s}s` : `${s}с`;
  const m = Math.round(s / 60);
  if (m < 60) return en ? `${m} min` : `${m}мин`;
  const h = Math.round(m / 60);
  if (h < 24) return en ? `${h} h` : `${h}ч`;
  return en ? `${Math.round(h / 24)} d` : `${Math.round(h / 24)}д`;
}

function agoLabel(ts: string | null, now: number, en: boolean): { text: string; ms: number } {
  if (!ts) return { text: "—", ms: Infinity };
  const ms = now - Date.parse(ts);
  const sec = Math.max(0, Math.round(ms / 1000));
  if (sec < 60) return { text: en ? `${sec}s ago` : `${sec}с назад`, ms };
  if (sec < 3600) return { text: en ? `${Math.round(sec / 60)} min ago` : `${Math.round(sec / 60)}мин назад`, ms };
  if (sec < 86400) return { text: en ? `${Math.round(sec / 3600)} h ago` : `${Math.round(sec / 3600)}ч назад`, ms };
  return { text: en ? `${Math.round(sec / 86400)} d ago` : `${Math.round(sec / 86400)}д назад`, ms };
}

// Ошибка считается «свежей» столько времени. Счётчики ошибок в /health —
// накопительные с момента запуска процесса, поэтому красить строку по ним
// нельзя: одна сетевая осечка утром держала бы панель красной до вечера,
// хотя данные идут. Красное = проблема ПРЯМО СЕЙЧАС.
const RECENT_ERROR_MS = 15 * 60_000;

function isRecent(at: string | null | undefined, now: number): boolean {
  if (!at) return false;
  const ts = Date.parse(at);
  return Number.isFinite(ts) && now - ts < RECENT_ERROR_MS;
}

export default function AdminForex() {
  const en = useI18n().locale === "en";
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [purging, setPurging] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/forex", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setData(await res.json());
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  // Пара снята со сбора, но её свечи остались в FxCandle — здесь они и
  // убираются, иначе таблица навсегда остаётся с мёртвыми строками.
  const purgeSymbol = useCallback(async (symbol: string) => {
    if (!confirm(en ? `Delete all ${symbol} candles from FxCandle? This cannot be undone.` : `Удалить все свечи ${symbol} из FxCandle? Действие необратимо.`)) return;
    setPurging(symbol);
    try {
      const res = await fetch("/api/admin/forex/purge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ symbol }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setError(en ? `HTTP ${res.status}` : d.error ?? `HTTP ${res.status}`);
      } else {
        await load();
      }
    } catch {
      setError(en ? "Could not delete the candles." : "Не удалось удалить свечи.");
    } finally {
      setPurging(null);
    }
  }, [load, en]);

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      if (!alive) return;
      await load();
      if (alive) timer.current = setTimeout(tick, POLL_MS);
    };
    tick();
    return () => {
      alive = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, [load]);

  if (!data && !error) {
    return <div className="mt-6 text-sm text-muted">{en ? "Loading…" : "Загрузка…"}</div>;
  }

  // То же, что в AdminCollector: локальное «сейчас» только до первого ответа.
  // eslint-disable-next-line react-hooks/purity -- fallback until data arrives
  const now = data ? Date.parse(data.now) : Date.now();
  const h = data?.health;
  const online = h?.ok && h.data?.healthy;
  const wsOk = h?.ok && h.data?.ws.connected;
  // Резерв включается сам, когда основной источник молчит (collector:
  // updateFallbackState). Иконку «WS отключён» в обычном режиме показывать
  // нельзя — это не поломка, а штатное состояние.
  const isFallback = !!h?.data?.fallbackActive;

  // Пары, у которых свежая свеча самого мелкого таймфрейма (5m) сильно
  // отстаёт — вероятный признак проблемы с этой конкретной парой.
  //
  // На закрытом рынке проверка отключается: с вечера пятницы до вечера
  // воскресенья свечей нет ни у одного источника, и раньше админка каждые
  // выходные показывала красное «N из N пар не обновляются». Предупреждение,
  // которое горит по расписанию, перестают читать.
  const marketClosed = isForexMarketClosed(now);

  // Что коллектор реально собирает ПРЯМО СЕЙЧАС. Таблица ниже строится по
  // содержимому FxCandle, а там остаются и пары, снятые со сбора, — их
  // свечи закономерно «отстают» и раньше поднимали тревогу навсегда
  // («6 из 7 пар не обновляются», хотя собирается ровно одна).
  const collected = new Set<string>(
    h?.data?.symbols
      ?? (data?.config.filter((c) => c.enabled).map((c) => c.symbol))
      ?? data?.envSymbols
      ?? [],
  );
  const isCollected = (symbol: string) => collected.size === 0 || collected.has(symbol);
  const staleSymbols = data && !marketClosed
    ? data.symbols.filter((s) => {
        if (!isCollected(s)) return false;
        const cell = data.bySymbol[s]?.["5m"];
        if (!cell?.lastT) return true;
        return now - Date.parse(cell.lastT) > INTERVAL_MS["5m"] * 3;
      })
    : [];
  const droppedSymbols = data ? data.symbols.filter((s) => !isCollected(s)) : [];

  return (
    <div className="mt-6 space-y-6">
      {error && (
        <div className="card p-4 border-loss/40 text-sm text-loss">{en ? "Load error:" : "Ошибка загрузки:"} {error}</div>
      )}

      {marketClosed && (
        <div className="card p-4 border-border-strong/60 flex items-start gap-3 text-sm text-muted">
          <CalendarClock size={18} className="text-faint shrink-0 mt-0.5" />
          <div className="flex items-center gap-1.5">
            {en ? "The forex market is closed. New candles are expected on Sunday evening." : "Валютный рынок закрыт — новых свечей не будет до вечера воскресенья"}
            <Hint text={en ? "Forex trades from Sunday evening to Friday evening UTC. Freshness checks are paused during the weekend." : "Форекс торгуется с вечера воскресенья по вечер пятницы (UTC). На выходных отсутствие свежих свечей — норма, а не сбой, поэтому проверка отставания пар на это время отключена."} />
          </div>
        </div>
      )}

      {droppedSymbols.length > 0 && (
        <div className="card p-4 border-border-strong/60 flex items-start gap-3 text-sm text-muted">
          <AlertTriangle size={18} className="text-faint shrink-0 mt-0.5" />
          <div>
            <div className="flex items-center gap-1.5">
              {en ? "Stored candles for pairs no longer tracked:" : "В базе остались свечи пар, которые больше не собираются:"} {droppedSymbols.join(", ")}
              <Hint text={en ? "The pair is disabled or removed from the collector. Its candles still take up space in FxCandle. Use Delete data in the table below to remove them." : "Пара удалена из списка коллектора (или выключена), но её история в FxCandle осталась. На сбор и графики это не влияет — только занимает место. Удалить можно кнопкой «удалить данные» в таблице ниже."} />
            </div>
          </div>
        </div>
      )}

      {staleSymbols.length > 0 && (
        <div className="card p-4 border-loss/40 flex items-start gap-3 text-sm">
          <AlertTriangle size={18} className="text-loss shrink-0 mt-0.5" />
          <div>
            <div className="font-medium text-loss flex items-center gap-1.5">
              {staleSymbols.length} {en ? "of" : "из"} {collected.size || data?.symbols.length || 0} {en ? "pairs have stale 5m candles" : "пар(ы) не обновляются на 5m"} {">"}{en ? "15 min" : "15 мин"}
              <Hint text={en ? "No fresh 5-minute candle for over 15 minutes. The collector may be catching up after a restart or the provider may have stopped sending ticks. Check the WebSocket and tick count." : "У этих пар нет свежей 5-минутной свечи дольше 15 минут (3× длины свечи — запас на паузы рынка/сети). Обычно значит: коллектор недавно перезапущен и ещё не наверстал данные, либо реально пропали тики от источника (WS отключён / тиков 0)."} />
            </div>
            <div className="mt-1 text-muted">{staleSymbols.join(", ")}</div>
          </div>
        </div>
      )}

      {/* Статус коллектора */}
      <div className={clsx("card p-4 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm", online ? "border-profit/30" : "border-loss/30")}>
        <span className="flex items-center gap-2 font-medium">
          {online ? <CircleCheck size={18} className="text-profit" /> : <CircleX size={18} className="text-loss" />}
          forex-collector:{" "}
          {online ? (en ? "online" : "в сети") : h?.ok ? (en ? "not ready" : "не готов") : (en ? "unreachable" : "недоступен")}
          <Hint text={en ? "Online means forex-collector is healthy. Not ready means the process is running but has yet to pass its health check, for example during backfill. Unreachable means /health is not responding." : "Статус самого процесса forex-collector (отдельный сервис): в сети — процесс работает исправно; не готов — процесс запущен, но ещё не прошёл проверку здоровья (например, идёт бэкафилл); недоступен — не отвечает на /health вовсе."} />
        </span>
        {h?.ok && h.data && (
          <>
            <span className="text-muted flex items-center gap-1">
              {en ? "uptime:" : "время работы:"} {fmtUptime(h.data.uptimeMs, en)}
              <Hint text={en ? "Time since forex-collector last restarted." : "Сколько времени процесс forex-collector работает без перезапуска."} />
            </span>
            <span className="text-muted flex items-center gap-1">
              {en ? "pairs:" : "пар:"} {h.data.instruments}
              <Hint text={en ? "Number of currency pairs tracked by the collector." : "Сколько валютных пар коллектор сейчас отслеживает (подписан на них)."} />
            </span>
            <span className="flex items-center gap-1.5 text-muted">
              {wsOk ? <Wifi size={14} className={isFallback ? "text-loss" : "text-profit"} /> : <WifiOff size={14} className={isFallback ? "text-loss" : "text-faint"} />}
              Finnhub WS: {h.data.ws.apiKeySet === false
                ? (en ? "key missing" : "ключ не задан")
                : isFallback
                  ? (wsOk ? (en ? "active (Dukascopy silent)" : "ПОДХВАТИЛ (Dukascopy молчит)") : (en ? "connecting…" : "поднимается…"))
                  : (en ? "standby" : "в резерве")}
              {h.data.ws.reconnects > 0 && (en ? ` (reconnects: ${h.data.ws.reconnects})` : ` (реконнектов: ${h.data.ws.reconnects})`)}
              <Hint text={en ? "Finnhub WebSocket is the backup for currency ticks. It remains on standby until Dukascopy stops responding. Metals are unavailable on Finnhub. Without FINNHUB_API_KEY there is no backup." : "Finnhub WebSocket — РЕЗЕРВНЫЙ источник тиков по валютным парам. В обычном режиме соединение не поднимается вовсе («в резерве») — данные идут из Dukascopy. «ПОДХВАТИЛ» означает, что основной источник замолчал и коллектор переключился на тики; металлы в этом режиме не обновляются, у Finnhub их нет. «Ключ не задан» — FINNHUB_API_KEY пуст, то есть резерва нет совсем."} />
            </span>
            <span className="text-muted flex items-center gap-1">
              {en ? "ticks:" : "тиков:"} {h.data.ws.totalTrades.toLocaleString(en ? "en-US" : "ru-RU")}
              <Hint text={en ? "Ticks received from Finnhub since startup. A connected socket with zero ticks may indicate inactive symbols or a subscription problem." : "Сколько сделок (тиков) коллектор получил от Finnhub WS с момента запуска. Если WS подключён, но тиков 0 — с сервера реально ничего не приходит (нет активности по подписанным символам или проблема с подпиской)."} />
            </span>
            <span className="text-muted flex items-center gap-1">
              {en ? "last tick:" : "последний тик:"} {agoLabel(h.data.ws.lastTradeAt, now, en).text}
              <Hint text={en ? "Time since the last Finnhub WebSocket tick." : "Сколько времени прошло с последней полученной сделки от Finnhub WS."} />
            </span>
            <span className="text-muted flex items-center gap-1">
              Twelve Data: {h.data.twelveData.enabled === false
                ? (en ? "disabled" : "выключен")
                : h.data.twelveData.apiKeySet ? (en ? `${h.data.twelveData.totalCalls} requests` : `${h.data.twelveData.totalCalls} запросов`) : (en ? "key missing" : "ключ не задан")}
              <Hint text={en ? "Twelve Data is the last fallback, disabled by default unless FX_TWELVEDATA_ENABLED=1. Dukascopy supplies history because the free limit of 800 calls per day cannot cover all pairs and timeframes." : "Twelve Data — резерв последней очереди. По умолчанию выключен (FX_TWELVEDATA_ENABLED≠1): историю по всем парам теперь приносит Dukascopy, а бесплатного лимита Twelve Data в 800 запросов/сутки на все пары и таймфреймы не хватало."} />
            </span>
            {h.data.dukascopy && (
              <span className={clsx(
                "flex items-center gap-1",
                // Красным только если источник молчит прямо сейчас (пошла
                // серия сбоев) или последняя ошибка совсем свежая.
                (h.data.dukascopy.failStreak ?? 0) > 0 || isRecent(h.data.dukascopy.lastError?.at, now)
                  ? "text-loss"
                  : "text-muted",
              )}>
                {en ? "Dukascopy (primary):" : "Dukascopy (основной):"} {h.data.dukascopy.symbols.length > 0
                  ? (en ? `${h.data.dukascopy.symbols.join(", ")} · ${h.data.dukascopy.totalCalls} requests` : `${h.data.dukascopy.symbols.join(", ")} · ${h.data.dukascopy.totalCalls} запросов`)
                  : (en ? "no symbols configured" : "инструменты не заданы")}
                {h.data.dukascopy.errors > 0 && (en ? ` · errors: ${h.data.dukascopy.errors}` : ` · ошибок: ${h.data.dukascopy.errors}`)}
                {h.data.dukascopy.lastError && (
                  <span className="text-faint">
                    {en ? "(latest:" : "(последняя:"} {h.data.dukascopy.lastError.symbol} {h.data.dukascopy.lastError.interval} — {h.data.dukascopy.lastError.message}, {agoLabel(h.data.dukascopy.lastError.at, now, en).text})
                  </span>
                )}
                <Hint text={en ? "Dukascopy provides currency and metals data without an API key. The collector polls it every few seconds. Errors accumulate since startup. Red indicates a silent source or an error within 15 minutes. Repeated missed updates trigger the Finnhub backup." : "Dukascopy — основной источник данных по ВСЕМ инструментам: и валютным парам, и металлам. Ключ ему не нужен, опрашивается раз в несколько секунд. Здесь: какие инструменты через него собираются, сколько запросов сделано с запуска и сколько из них не удалось. Счётчик ошибок накопительный за всё время работы процесса — одиночные сетевые осечки в нём остаются навсегда; строка краснеет, только если источник молчит прямо сейчас или последняя ошибка была меньше 15 минут назад. Если он замолчит на несколько циклов подряд, коллектор сам поднимет резервный Finnhub."} />
              </span>
            )}
            {h.data.dukascopy && (
              <span className="text-muted flex items-center gap-1">
                {en ? "last Dukascopy response:" : "последний ответ Dukascopy:"} {agoLabel(h.data.dukascopy.lastOkAt, now, en).text}
                <Hint text={en ? "Time since the last Dukascopy update. Longer gaps are expected on weekends." : "Когда Dukascopy в последний раз отдал данные. На закрытом рынке (выходные) время растёт — это норма: новых свечей нет."} />
              </span>
            )}
            {h.data.ticks && (
              <span className={clsx(
                "flex items-center gap-1",
                isRecent(h.data.ticks.lastError?.at, now) ? "text-loss" : "text-muted",
              )}>
                {en ? "tick interval:" : "тики: раз в"} {h.data.ticks.pollSec}{en ? "s ·" : "с ·"} {h.data.ticks.totalCalls} {en ? "requests" : "запросов"}
                {h.data.ticks.errors > 0 && (en ? ` · errors: ${h.data.ticks.errors}` : ` · ошибок: ${h.data.ticks.errors}`)}
                {h.data.ticks.lastError && (
                  <span className="text-faint">
                    {en ? "(latest:" : "(последняя:"} {h.data.ticks.lastError.symbol} — {h.data.ticks.lastError.message}, {agoLabel(h.data.ticks.lastError.at, now, en).text})
                  </span>
                )}
                <Hint text={en ? "Dukascopy ticks build the current 1m, 5m and 15m candles. Closed bars arrive separately. Errors accumulate over time, but the row turns red only for errors in the last 15 minutes." : "Опрос тиков Dukascopy: из них собирается ТЕКУЩАЯ (ещё не закрытая) минутка, а из неё — текущие бары 5m/15m. Закрытые бары приходят отдельным опросом свечей. Без тиков последняя свеча на минутном графике появлялась бы только после закрытия минуты. Счётчик ошибок накопительный: пара таймаутов на тысячи запросов — норма, красным строка становится, только если сбой был меньше 15 минут назад."} />
              </span>
            )}
            <span className="text-muted flex items-center gap-1">
              {en ? "backfill:" : "бэкафилл:"} {h.data.backfillDone ? (en ? "complete" : "завершён") : (en ? "running…" : "идёт…")}
              <Hint text={en ? "The collector loads historical candles on startup. The table may be incomplete while backfill is running." : "Первоначальная догрузка исторической части свечей при старте коллектора (Twelve Data по валютным парам, Dukascopy по металлам и 1m). Пока «идёт…» — таблица свечей ниже может быть неполной."} />
            </span>
            {h.data.errors > 0 && (
              <span className="text-loss flex items-center gap-1">
                {en ? "write errors:" : "ошибок записи:"} {h.data.errors}
                <Hint text={en ? "Failed database writes since the collector started." : "Сколько раз коллектор не смог записать данные в БД с момента запуска."} />
              </span>
            )}
          </>
        )}
        {h && !h.ok && <span className="text-loss text-xs">{collectorError(h.error, en)}</span>}
      </div>

      {/* Матрица пара × таймфрейм */}
      {data && (
        <div className="card p-4 overflow-x-auto">
          <h3 className="text-sm font-medium mb-3 flex items-center gap-1.5">
            {en ? "Candles by pair (FxCandle)" : "Свечи по парам (FxCandle)"}
            <Hint text={en ? "Each cell shows the candle count and time since the latest candle. Red means a delay of more than three bars. Inactive pairs retain their history until you choose Delete data." : "Для каждой пары и таймфрейма: слева — сколько всего свечей сохранено в БД, справа после «·» — сколько времени прошло с последней (самой свежей) свечи. Красным помечены ячейки, где последняя свеча отстаёт больше чем на 3× длины своей свечи (например, для 1h — больше 3 часов). Пары с пометкой «не собирается» сняты со сбора (их нет в списке коллектора) — их свечи просто лежат в БД, отставание для них норма; кнопка «удалить данные» убирает их из FxCandle."} />
          </h3>
          <table className="w-full text-xs tabular-nums">
            <thead>
              <tr className="text-faint text-left border-b border-border/50">
                <th className="font-medium py-1 pr-4">{en ? "Pair" : "Пара"}</th>
                {data.intervals.map((iv) => (
                  <th key={iv} className="font-medium py-1 pr-4 text-right">{iv}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.symbols.map((symbol) => {
                const dropped = !isCollected(symbol);
                return (
                  <tr key={symbol} className="border-b border-border/20">
                    <td className="py-1 pr-4 font-medium whitespace-nowrap">
                      <span className={dropped ? "text-faint" : undefined}>{symbol}</span>
                      {dropped && (
                        <>
                          <span className="ml-2 text-[10px] text-faint border border-border/50 rounded px-1 py-px">
                            {en ? "inactive" : "не собирается"}
                          </span>
                          <button
                            onClick={() => void purgeSymbol(symbol)}
                            disabled={purging === symbol}
                            title={en ? "Delete this pair’s candles from FxCandle" : "Удалить свечи этой пары из FxCandle"}
                            className="ml-2 text-[10px] text-loss hover:underline disabled:opacity-50"
                          >
                            {purging === symbol ? (en ? "deleting…" : "удаляю…") : (en ? "Delete data" : "удалить данные")}
                          </button>
                        </>
                      )}
                    </td>
                    {data.intervals.map((iv) => {
                      const cell = data.bySymbol[symbol]?.[iv];
                      if (!cell) return <td key={iv} className="py-1 pr-4 text-right text-faint">—</td>;
                      const ago = agoLabel(cell.lastT, now, en);
                      const expectedMs = INTERVAL_MS[iv] ?? 0;
                      // Снятую со сбора пару красным не помечаем: её свечи
                      // отстают по определению, это не поломка.
                      const stale = !dropped && ago.ms > expectedMs * 3;
                      return (
                        <td key={iv} className={clsx("py-1 pr-4 text-right", stale ? "text-loss" : dropped ? "text-faint" : "text-muted")}>
                          {cell.count} <span className="text-faint">· {ago.text}</span>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
              {data.symbols.length === 0 && (
                <tr><td colSpan={data.intervals.length + 1} className="py-4 text-center text-faint">{en ? "No data yet" : "Данных пока нет"}</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
