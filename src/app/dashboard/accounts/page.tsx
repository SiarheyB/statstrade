"use client";

import { useDashboardLoad } from "../useDashboardLoad";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Plus,
  RefreshCw,
  Trash2,
  Database,
  ShieldCheck,
  AlertTriangle,
  CheckCircle2,
  Upload,
  X,
  KeyRound,
  Copy,
  Check,
  PlugZap,
  Download,
  ChevronRight,
  Undo2,
} from "lucide-react";
import { fmtDate, fmtMoney } from "@/lib/format";
import { Term } from "@/components/Term";
import { accountLabel } from "@/lib/annotations";
import { apiMessage } from "@/lib/i18n/apiMessage";
import { useI18n } from "@/lib/i18n/provider";
import { Select } from "@/components/Select";
import { useSync, type ImportProg } from "@/components/SyncProvider";
import { gzipForUpload } from "@/lib/mt/gzipClient";
import { SUPPORTED_EXCHANGES, isExchangeId } from "@/lib/exchangeIds";

// Ключевые слова, указывающие на ошибку прав доступа API-ключа.
// Если syncError содержит хотя бы одно из них — показываем пользователю
// специальное предупреждение со ссылкой на страницу управления API ключами биржи.
const PERMISSION_ERROR_KEYWORDS = [
  "permission",
  "No permission",
  "access",
  "forbidden",
  "Forbidden",
  "HTTP 403",
  "HTTP 401",
  "API key",
  "invalid key",
  "InvalidKey",
  "signature",
  "InvalidSignature",
];

type Account = {
  id: string;
  exchange: string;
  label: string;
  source: string;
  accountCurrency: string;
  importedCount: number;
  marketType: string;
  demoTrading: boolean;
  apiKeyMasked: string | null;
  lastSyncAt: string | null;
  syncStatus: string;
  syncError: string | null;
  syncPhase: string | null;
  syncCursor: number;
  syncTotal: number;
  syncImported: number;
  fullSyncAt: string | null;
  autoSync: boolean;
  syncIntervalMinutes: number;
  fillCount: number;
  // Из них синтетические (кнопка «Демо»): реальных = fillCount - demoFillCount.
  demoFillCount: number;
  // Выгрузка из советника TradeGridPanel (POST /api/mt/push).
  pushConnected?: boolean;
  lastPushAt?: string | null;
};

const INTERVALS = [15, 30, 60, 240, 720, 1440];

// Сколько сделок генерирует seedDemoData — показываем в подтверждении.
const DEMO_TRADE_COUNT = 140;

type ExchangeOpt = { id: string; name: string; needsPassphrase: boolean; supportsDemo: boolean };

// MetaTrader — отдельный источник (файловый импорт), всегда доступен.
const MT_SOURCES: ExchangeOpt[] = [
  { id: "mt4", name: "MetaTrader 4", needsPassphrase: false, supportsDemo: false },
  { id: "mt5", name: "MetaTrader 5", needsPassphrase: false, supportsDemo: false },
];
// Фолбэк, пока не загрузился список включённых бирж из /api/exchanges.
const FALLBACK_CCXT: ExchangeOpt[] = [
  { id: "binance", name: "Binance", needsPassphrase: false, supportsDemo: true },
  { id: "bybit", name: "Bybit", needsPassphrase: false, supportsDemo: true },
  { id: "okx", name: "OKX", needsPassphrase: true, supportsDemo: true },
];

const ACCOUNT_CURRENCIES = ["USD", "EUR", "GBP", "JPY", "CHF", "AUD", "CAD"];

const isMtSource = (s: string) => s === "mt4" || s === "mt5";

export default function AccountsPage() {
  const { t, locale } = useI18n();
  // Exchange syncing is driven by the dashboard-level SyncProvider so a running
  // scan survives navigation between dashboard pages.
  const { progress, syncing, importing, importReport, completedAt, notice, setNotice, syncAccount } =
    useSync();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [tokenFor, setTokenFor] = useState<Account | null>(null);

  const request = useCallback(async (signal: AbortSignal) => {
    // Только эта страница запрашивает счётчики сделок.
    const res = await fetch("/api/accounts?counts=1", { signal });
    if (!res.ok) throw Error();
    const rows = await res.json();
    if (!signal.aborted) setAccounts(rows);
  }, []);
  const { loading, failed, reload: load } = useDashboardLoad(request, { revision: completedAt });

  function marketLabel(m: string): string {
    if (m === "spot") return t("acc.market.spot");
    if (m === "futures") return t("acc.market.futures");
    return t("acc.market.both");
  }

  // Демо-данные подмешиваются в статистику счёта, поэтому на счёте с живыми
  // сделками сервер их не грузит без ?force=1 (см. роут). Кнопка там и так
  // заблокирована — подтверждение остаётся на случай одних лишь демо-сделок.
  async function seedDemo(id: string) {
    const a = accounts.find((x) => x.id === id);
    if (!confirm(t("acc.demoConfirm", { n: DEMO_TRADE_COUNT }))) return;
    const force = (a?.fillCount ?? 0) - (a?.demoFillCount ?? 0) > 0;
    setBusy(id);
    setNotice(null);
    try {
      const res = await fetch(`/api/accounts/${id}/demo${force ? "?force=1" : ""}`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) setNotice(data.error ?? t("settings.saveError"));
      else setNotice(t("acc.notice.demo", { n: data.imported }));
    } finally {
      setBusy(null);
      load();
    }
  }

  // Откат демо: сносит только синтетические филлы, реальные остаются.
  async function rollbackDemo(id: string) {
    if (!confirm(t("acc.demoRollbackConfirm"))) return;
    setBusy(id);
    setNotice(null);
    try {
      const res = await fetch(`/api/accounts/${id}/demo`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) setNotice(data.error ?? t("settings.saveError"));
      else setNotice(t("acc.notice.demoRolledBack", { n: data.deleted }));
    } finally {
      setBusy(null);
      load();
    }
  }

  // Roll back the last imported report for an MT account.
  async function rollbackImport(id: string) {
    if (!confirm(t("acc.mt.rollbackConfirm"))) return;
    setBusy(id);
    setNotice(null);
    try {
      const res = await fetch(`/api/accounts/${id}/import`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) setNotice(data.error ?? t("settings.saveError"));
      else setNotice(t("acc.mt.rolledBack", { n: data.deleted }));
    } finally {
      setBusy(null);
      load();
    }
  }

  // Импорт отчёта живёт в SyncProvider (layout дашборда): загрузка должна
  // продолжаться, когда пользователь уходит с этой страницы, а вместе с её
  // размонтированием запрос бы оборвался.

  async function remove(id: string) {
    if (!confirm(t("acc.confirmDelete"))) return;
    setBusy(id);
    await fetch(`/api/accounts/${id}`, { method: "DELETE" });
    setBusy(null);
    load();
  }

  async function updateAuto(
    id: string,
    patch: Partial<Pick<Account, "autoSync" | "syncIntervalMinutes">>,
  ) {
    setAccounts((prev) => prev.map((a) => (a.id === id ? { ...a, ...patch } : a)));
    await fetch(`/api/accounts/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    }).catch(() => {});
  }

  return (
    <div className="px-6 py-5 max-w-5xl mx-auto">
      <div className="flex items-center justify-between mb-5">
        <div>
          <h1 className="text-xl font-semibold">{t("acc.title")}</h1>
          <p className="text-sm text-muted">{t("acc.subtitle")}</p>
        </div>
        <button
          onClick={() => setShowForm(true)}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-accent text-white text-sm font-medium hover:bg-accent/90 transition"
        >
          <Plus size={16} />
          {t("acc.add")}
        </button>
      </div>

      <div className="card p-3 mb-5 flex items-start gap-3 text-sm text-muted">
        <ShieldCheck size={18} className="text-profit shrink-0 mt-0.5" />
        <p>{t("acc.security")}</p>
      </div>

      <div className="card p-3 mb-5 flex items-start gap-3 text-sm text-muted">
        <RefreshCw size={18} className="text-accent shrink-0 mt-0.5" />
        <p>{t("acc.updateNote")}</p>
      </div>

      {notice && (
        <div className="card p-3 mb-5 text-sm flex items-center justify-between gap-3">
          <span>{apiMessage(notice, locale)}</span>
          <button aria-label={t("common.close")} onClick={() => setNotice(null)} className="text-faint hover:text-fg">
            <X size={16} />
          </button>
        </div>
      )}

      {failed ? (
        <div role="alert" className="text-sm text-loss">{t("common.error")}</div>
      ) : loading ? (
        <div className="text-sm text-faint">{t("common.loading")}</div>
      ) : accounts.length === 0 ? (
        <div className="card p-10 text-center">
          <p className="text-muted mb-4">{t("acc.empty")}</p>
          <button
            onClick={() => setShowForm(true)}
            className="px-5 py-2.5 rounded-lg bg-accent text-white font-medium hover:bg-accent/90 transition"
          >
            {t("acc.connectFirst")}
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {accounts.map((a) => (
            <div key={a.id} className="card p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <ExchangeBadge exchange={a.exchange} />
                  <div>
                    <div className="font-medium flex items-center gap-2">
                      {accountLabel(a.label, locale)}
                      {a.demoTrading && (
                        <span className="text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded bg-warn/15 text-warn">
                          {t("acc.demo")}
                        </span>
                      )}
                      <StatusPill status={a.syncStatus} />
                    </div>
                    <div className="text-xs text-faint">
                      {isMtSource(a.source) ? (
                        <>
                          {a.accountCurrency} · {t("acc.mt.tradesCount", { n: a.importedCount })}
                          {a.pushConnected && (
                            <span className="inline-flex items-center gap-1 ml-2 text-muted">
                              <PlugZap size={12} />
                              {a.lastPushAt
                                ? t("acc.push.connectedAt", { date: fmtDate(a.lastPushAt) })
                                : t("acc.push.connected")}
                            </span>
                          )}
                        </>
                      ) : (
                        <>
                          {marketLabel(a.marketType)} · {a.apiKeyMasked} ·{" "}
                          {t("acc.fillsCount", { n: a.fillCount })}
                        </>
                      )}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {/* Советник TradeGridPanel написан на MQL5 — только MT5 */}
                  {a.source === "mt5" && (
                    <button
                      onClick={() => setTokenFor(a)}
                      disabled={busy === a.id}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg input-base text-sm hover:border-border-strong disabled:opacity-50"
                    >
                      <KeyRound size={14} />
                      {t("acc.push.button")}
                    </button>
                  )}
                  {isMtSource(a.source) ? (
                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-accent/15 text-accent text-sm hover:bg-accent/25 cursor-pointer">
                      <input
                        type="file"
                        accept=".htm,.html,.html"
                        className="hidden"
                        disabled={busy === a.id || !!importing[a.id]}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void importReport(a.id, f);
                          e.currentTarget.value = "";
                        }}
                      />
                      <Upload size={14} />
                      {t("acc.mt.import")}
                    </label>
                  ) : null}
                  {isMtSource(a.source) && a.importedCount > 0 && (
                    <button
                      onClick={() => rollbackImport(a.id)}
                      disabled={busy === a.id}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg input-base text-sm hover:border-border-strong disabled:opacity-50"
                    >
                      {t("acc.mt.rollback")}
                    </button>
                  )}
                  {!isMtSource(a.source) && (
                    <>
                      {a.demoFillCount > 0 && (
                        <button
                          onClick={() => rollbackDemo(a.id)}
                          disabled={busy === a.id}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg input-base text-sm hover:border-border-strong disabled:opacity-50"
                        >
                          <Undo2 size={14} />
                          {t("acc.demoRollback")}
                        </button>
                      )}
                      <button
                        onClick={() => seedDemo(a.id)}
                        disabled={busy === a.id || a.fillCount - a.demoFillCount > 0}
                        title={
                          a.fillCount - a.demoFillCount > 0 ? t("acc.demoBlocked") : undefined
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg input-base text-sm hover:border-border-strong disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <Database size={14} />
                        {t("acc.demo")}
                      </button>
                      <button
                        onClick={() => syncAccount(a.id)}
                        disabled={busy === a.id || syncing[a.id]}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-accent/15 text-accent text-sm hover:bg-accent/25 disabled:opacity-50"
                      >
                        <RefreshCw size={14} className={syncing[a.id] ? "animate-spin" : ""} />
                        {t("acc.sync")}
                      </button>
                    </>
                  )}
                  <button
                    onClick={() => remove(a.id)}
                    disabled={busy === a.id}
                    className="p-1.5 rounded-lg text-faint hover:text-loss hover:bg-surface-2 disabled:opacity-50"
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              </div>
              <div className="flex items-center gap-4 mt-2 text-xs text-faint">
                <span>
                  {t("acc.lastSync")} {a.lastSyncAt ? fmtDate(a.lastSyncAt) : t("acc.never")}
                </span>
                {a.fullSyncAt && busy !== a.id && !syncing[a.id] && (
                  <button
                    onClick={() => syncAccount(a.id, true)}
                    className="text-faint hover:text-accent transition underline-offset-2 hover:underline"
                  >
                    {t("acc.sync.rescan")}
                  </button>
                )}
                {a.syncError && !progress[a.id] && (
                  <PermissionErrorBanner
                    error={a.syncError}
                    exchange={a.exchange}
                    isMt={isMtSource(a.source)}
                  />
                )}
              </div>

              {progress[a.id] && (
                <ProgressBar
                  done={progress[a.id].done}
                  total={progress[a.id].total}
                  imported={progress[a.id].imported}
                  phase={progress[a.id].phase}
                />
              )}

              {importing[a.id] && <ImportProgressBar prog={importing[a.id]} />}

              {!isMtSource(a.source) && (
                <div className="flex items-center gap-3 mt-3 pt-3 border-t border-border text-xs">
                  <button
                    onClick={() => updateAuto(a.id, { autoSync: !a.autoSync })}
                    aria-pressed={a.autoSync}
                    className={`relative inline-flex h-5 w-9 items-center rounded-full transition ${
                      a.autoSync ? "bg-accent" : "bg-border"
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 rounded-full bg-white transition ${
                        a.autoSync ? "translate-x-4" : "translate-x-1"
                      }`}
                    />
                  </button>
                  <span className={a.autoSync ? "text-fg" : "text-muted"}>
                    {t("acc.autoSync")}
                  </span>
                  <span className="text-faint">{t("acc.every")}</span>
                  <Select
                    value={String(a.syncIntervalMinutes)}
                    disabled={!a.autoSync}
                    onChange={(e) =>
                      updateAuto(a.id, { syncIntervalMinutes: Number(e.target.value) })
                    }
                    className="input-base py-1 text-xs cursor-pointer disabled:opacity-50"
                  >
                    {INTERVALS.map((v) => (
                      <option key={v} value={v}>
                        {t(`acc.interval.${v}`)}
                      </option>
                    ))}
                  </Select>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {tokenFor && (
        <PushTokenModal
          account={tokenFor}
          onClose={() => {
            setTokenFor(null);
            load();
          }}
        />
      )}

      {showForm && (
        <AccountForm
          onClose={() => setShowForm(false)}
          onCreated={() => {
            setShowForm(false);
            load();
          }}
        />
      )}
    </div>
  );
}

// Поддерживаем два формата из стандартных инструкций. Текст администратора
// остаётся текстом, ссылки разрешены только на страницу API выбранной биржи.
function ExchangeGuide({ text, exchange }: { text: string; exchange: string }) {
  const docs = isExchangeId(exchange) ? SUPPORTED_EXCHANGES[exchange].docsUrl : null;
  return text.split(/(\*\*[^*\n]+\*\*|\[[^\]\n]+\]\(https:\/\/[^)\s]+\))/g).map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**")) return <strong key={i}>{part.slice(2, -2)}</strong>;
    const link = /^\[([^\]]+)\]\((https:\/\/[^)]+)\)$/.exec(part);
    if (!link || link[2] !== docs) return part;
    return <a key={i} href={docs} target="_blank" rel="noopener noreferrer" className="text-accent underline">{link[1]}</a>;
  });
}

function AccountForm({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: () => void;
}) {
  const { t, locale } = useI18n();
  const [ccxtOpts, setCcxtOpts] = useState<ExchangeOpt[]>(FALLBACK_CCXT);
  const [exchange, setExchange] = useState("binance");
  const [guides, setGuides] = useState<{ locale: string; text: Record<string, string> } | null>(null);
  const guideMap = guides?.locale === locale ? guides.text : null;
  const [label, setLabel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [apiSecret, setApiSecret] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [marketType, setMarketType] = useState("both");
  const [demoTrading, setDemoTrading] = useState(false);
  const [accountCurrency, setAccountCurrency] = useState("USD");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<
    { parsed: number; netTotal: number; symbols: string[]; format: string; deposit: number | null } | null
  >(null);
  const [previewing, setPreviewing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Включённые биржи (из /api/exchanges) + MetaTrader.
  const EXCHANGES: ExchangeOpt[] = [...ccxtOpts, ...MT_SOURCES];

  useEffect(() => {
    let alive = true;
    (async () => {
      const res = await fetch("/api/exchanges");
      if (!res.ok || !alive) return;
      const d = await res.json();
      if (!Array.isArray(d.exchanges) || d.exchanges.length === 0) return;
      setCcxtOpts(d.exchanges);
      // Если текущий выбор пропал из включённых — переключаемся на первую доступную.
      const ids = [...d.exchanges.map((e: ExchangeOpt) => e.id), ...MT_SOURCES.map((m) => m.id)];
      setExchange((prev) => (ids.includes(prev) ? prev : d.exchanges[0]?.id ?? "binance"));
    })();
    return () => {
      alive = false;
    };
  }, []);

  // Загружаем гайды подключения для бирж
  useEffect(() => {
    let alive = true;
    (async () => {
      const res = await fetch("/api/exchange-guides");
      if (!res.ok || !alive) return;
      const d = await res.json();
      if (d.guides && alive) setGuides({ locale, text: d.guides });
    })();
    return () => {
      alive = false;
    };
  }, [locale]);

  const isMt = isMtSource(exchange);
  const needsPassphrase = EXCHANGES.find((e) => e.id === exchange)?.needsPassphrase;
  const supportsDemo = EXCHANGES.find((e) => e.id === exchange)?.supportsDemo;

  // Parse the selected report (no DB write) to preview before importing.
  async function pickFile(f: File | null) {
    setFile(f);
    setPreview(null);
    setError(null);
    if (!f) return;
    setPreviewing(true);
    try {
      const fd = new FormData();
      fd.append("file", await gzipForUpload(f));
      fd.append("source", exchange);
      fd.append("accountCurrency", accountCurrency);
      const res = await fetch("/api/mt/preview", { method: "POST", body: fd });
      // Ответ разбираем ТОЛЬКО как возможный JSON: до приложения стоит nginx,
      // и на 413/502/504 он отдаёт свою HTML-страницу. Раньше res.json() на
      // ней бросал, а catch'а не было вовсе — исключение улетало в никуда, и
      // человек видел выбранный файл без сводки и без единого слова о том,
      // что пошло не так (ровно так выглядел 413 на отчёте за весь период).
      const d = await res.json().catch(() => null);
      if (!res.ok) {
        setError(
          d?.error ??
            (res.status === 413
              ? t("acc.mt.tooLarge")
              : t("acc.mt.previewFailed", { status: String(res.status) })),
        );
        return;
      }
      if (!d) {
        setError(t("acc.mt.previewFailed", { status: String(res.status) }));
        return;
      }
      setPreview({
        parsed: d.parsed,
        netTotal: d.netTotal,
        symbols: d.symbols,
        format: d.format,
        deposit: d.deposit ?? null,
      });
    } catch {
      // Сеть отвалилась, запрос прерван вкладкой, файл не дочитался.
      setError(t("acc.mt.previewNetwork"));
    } finally {
      setPreviewing(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      if (isMt) {
        if (!file) {
          setError(t("acc.mt.noFile"));
          return;
        }
        // 1. create the MT account, 2. import the report into it.
        const cRes = await fetch("/api/accounts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ exchange, source: exchange, label, accountCurrency }),
        });
        const cData = await cRes.json();
        if (!cRes.ok) {
          setError(cData.error ?? t("settings.saveError"));
          return;
        }
        const fd = new FormData();
        fd.append("file", await gzipForUpload(file));
        const iRes = await fetch(`/api/accounts/${cData.id}/import`, { method: "POST", body: fd });
        const iData = await iRes.json();
        if (!iRes.ok) {
          setError(iData.error ?? t("settings.saveError"));
          return;
        }
        onCreated();
        return;
      }

      const res = await fetch("/api/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          exchange,
          label,
          apiKey,
          apiSecret,
          passphrase: needsPassphrase ? passphrase : undefined,
          marketType,
          demoTrading: supportsDemo ? demoTrading : false,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? t("settings.saveError"));
        return;
      }
      onCreated();
    } catch {
      setError(t("auth.networkError"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 bg-black/60 flex items-center justify-center p-4 z-50"
      onClick={onClose}
    >
      <div className="card w-full max-w-md max-h-[90dvh] overflow-y-auto p-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold">{t("acc.form.title")}</h2>
          <button onClick={onClose} aria-label={t("common.close")} className="text-faint hover:text-fg">
            <X size={18} />
          </button>
        </div>
        <form onSubmit={submit} className="space-y-3">
          <div>
            <label className="block text-xs text-muted mb-1">{t("acc.form.exchange")}</label>
            <Select
              className="input-base w-full cursor-pointer"
              value={exchange}
              onChange={(e) => setExchange(e.target.value)}
            >
              {EXCHANGES.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </Select>
            {/* Показываем гайд подключения, если выбран CCXT-обменник */}
            {!isMt && guideMap?.[exchange] && (
              <div className="mt-2 rounded-lg bg-surface-2/40 border border-border px-3 py-2.5 text-xs text-muted whitespace-pre-wrap leading-relaxed">
                <div className="font-medium text-fg mb-1">{t("acc.form.guideTitle")}</div>
                <ExchangeGuide exchange={exchange} text={guideMap[exchange]} />
              </div>
            )}
          </div>
          <div>
            <label className="block text-xs text-muted mb-1">{t("acc.form.label")}</label>
            <input
              className="input-base w-full"
              maxLength={60}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder={t("acc.form.labelPlaceholder")}
              required
            />
          </div>
          {isMt ? (
            <>
              <div>
                <label className="block text-xs text-muted mb-1">{t("acc.form.currency")}</label>
                <Select
                  className="input-base w-full cursor-pointer"
                  value={accountCurrency}
                  onChange={(e) => {
                    setAccountCurrency(e.target.value);
                    if (file) pickFile(file); // re-preview with the new currency
                  }}
                >
                  {ACCOUNT_CURRENCIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </Select>
              </div>
              <div className="rounded-lg bg-surface-2/40 border border-border px-3 py-2.5 text-xs text-muted">
                <div className="font-medium text-fg mb-1">
                  {exchange === "mt4" ? t("acc.mt.help.mt4.title") : t("acc.mt.help.mt5.title")}
                </div>
                <ol className="list-decimal list-inside space-y-0.5">
                  <li>{exchange === "mt4" ? t("acc.mt.help.mt4.1") : t("acc.mt.help.mt5.1")}</li>
                  <li>{exchange === "mt4" ? t("acc.mt.help.mt4.2") : t("acc.mt.help.mt5.2")}</li>
                  <li>{exchange === "mt4" ? t("acc.mt.help.mt4.3") : t("acc.mt.help.mt5.3")}</li>
                </ol>
              </div>
              <div>
                <label className="block text-xs text-muted mb-1">{t("acc.mt.report")}</label>
                <label className="flex flex-col items-center justify-center gap-1 border border-dashed border-border rounded-lg px-3 py-6 text-sm text-muted cursor-pointer hover:border-border-strong">
                  <Upload size={18} className="text-faint" />
                  <span>{file ? file.name : t("acc.mt.dropzone")}</span>
                  <input
                    type="file"
                    accept=".htm,.html"
                    className="hidden"
                    onChange={(e) => pickFile(e.target.files?.[0] ?? null)}
                  />
                </label>
                <p className="text-xs text-faint mt-1">{t("acc.mt.dropHint")}</p>
              </div>
              {previewing && <div className="text-xs text-faint">{t("common.loading")}</div>}
              {preview && (
                <div className="rounded-lg bg-surface-2/50 border border-border px-3 py-2 text-xs space-y-1">
                  <div className="font-medium text-fg uppercase">{preview.format}</div>
                  <div>{t("acc.mt.previewTrades", { n: preview.parsed })}</div>
                  <div>
                    {t("acc.mt.previewNet")}{" "}
                    <span className={preview.netTotal >= 0 ? "text-profit" : "text-loss"}>
                      {fmtMoney(preview.netTotal, { sign: true })} {accountCurrency}
                    </span>
                  </div>
                  {preview.deposit != null && (
                    <div>
                      {t("acc.mt.previewDeposit")}{" "}
                      <span className="text-fg">{fmtMoney(preview.deposit)} {accountCurrency}</span>
                    </div>
                  )}
                  <div className="text-faint truncate">{preview.symbols.join(", ")}</div>
                </div>
              )}
            </>
          ) : (
            <>
              <div>
                <label className="block text-xs text-muted mb-1">{t("acc.form.markets")}</label>
                <Select
                  className="input-base w-full cursor-pointer"
                  value={marketType}
                  onChange={(e) => setMarketType(e.target.value)}
                >
                  <option value="both">{t("acc.market.both")}</option>
                  <option value="spot">{t("acc.market.spot")}</option>
                  <option value="futures">{t("acc.market.futures")}</option>
                </Select>
              </div>
              {supportsDemo && (
                <label className="flex items-center gap-2 text-sm text-muted cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={demoTrading}
                    onChange={(e) => setDemoTrading(e.target.checked)}
                    className="accent-accent h-4 w-4"
                  />
                  {t("acc.form.demo")}
                </label>
              )}
              <div>
                <label htmlFor="account-apiKey" className="block text-xs text-muted mb-1">
                  <Term name="API Key">{locale === "ru" ? "Ключ API" : "API Key"}</Term>
                </label>
                <input id="account-apiKey"
                  className="input-base w-full font-mono text-xs"
                  maxLength={256}
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  required
                  autoComplete="off"
                />
              </div>
              <div>
                <label htmlFor="account-apiSecret" className="block text-xs text-muted mb-1">
                  <Term name="API Secret">{locale === "ru" ? "Секретный ключ API" : "API Secret"}</Term>
                </label>
                <input id="account-apiSecret"
                  type="password"
                  className="input-base w-full font-mono text-xs"
                  maxLength={256}
                  value={apiSecret}
                  onChange={(e) => setApiSecret(e.target.value)}
                  required
                  autoComplete="off"
                />
              </div>
              <p className="text-xs text-faint">{t("acc.form.ipHint")}</p>
              {needsPassphrase && (
                <div>
                  <label htmlFor="account-passphrase" className="block text-xs text-muted mb-1">
                    <Term name="Passphrase">{locale === "ru" ? "Кодовая фраза" : "Passphrase"}</Term>
                  </label>
                  <input id="account-passphrase"
                    type="password"
                    className="input-base w-full font-mono text-xs"
                    maxLength={128}
                    value={passphrase}
                    onChange={(e) => setPassphrase(e.target.value)}
                    required
                    autoComplete="off"
                  />
                </div>
              )}
            </>
          )}

          {error && (
            <div className="text-sm text-loss bg-loss/10 border border-loss/30 rounded-lg px-3 py-2">
              {apiMessage(error, locale)}
            </div>
          )}

          <button
            type="submit"
            disabled={saving || (isMt && !preview)}
            className="w-full py-2.5 rounded-lg bg-accent text-white font-medium hover:bg-accent/90 transition disabled:opacity-50"
          >
            {saving
              ? t("common.saving")
              : isMt && preview
                ? t("acc.mt.importN", { n: preview.parsed })
                : isMt
                  ? t("acc.mt.import")
                  : t("acc.form.connect")}
          </button>
        </form>
      </div>
    </div>
  );
}

// Токен для советника TradeGridPanel: выдаётся/перевыпускается и отзывается
// здесь, показывается один раз (в базе только sha256, см. lib/mt/push.ts).
function PushTokenModal({ account, onClose }: { account: Account; onClose: () => void }) {
  const { t, locale } = useI18n();
  const [token, setToken] = useState<string | null>(null);
  const [connected, setConnected] = useState(!!account.pushConnected);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function issue() {
    if (connected && !confirm(t("acc.push.reissueConfirm"))) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/accounts/${account.id}/push-token`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) setError(data.error ?? t("settings.saveError"));
      else {
        setToken(data.token);
        setConnected(true);
        setCopied(false);
      }
    } finally {
      setBusy(false);
    }
  }

  async function revoke() {
    if (!confirm(t("acc.push.revokeConfirm"))) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/accounts/${account.id}/push-token`, { method: "DELETE" });
      if (!res.ok) setError((await res.json()).error ?? t("settings.saveError"));
      else {
        setToken(null);
        setConnected(false);
      }
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (!token) return;
    try {
      await navigator.clipboard.writeText(token);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-4 z-50" onClick={onClose}>
      <div className="card w-full max-w-md max-h-[90dvh] overflow-y-auto p-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-lg font-semibold">{t("acc.push.title")}</h2>
          <button onClick={onClose} className="text-faint hover:text-fg" aria-label={t("acc.push.done")}>
            <X size={18} />
          </button>
        </div>
        <p className="text-sm text-muted mb-1">{accountLabel(account.label, locale)}</p>
        <p className="text-sm text-muted mb-3">{t("acc.push.hint")}</p>
        <Link
          href="/dashboard/advisor"
          className="flex items-center gap-2 mb-4 px-3 py-2 rounded-lg bg-accent/15 text-accent text-sm hover:bg-accent/25"
        >
          <Download size={16} />
          <span className="flex-1">{t("acc.push.download")}</span>
          <ChevronRight size={16} />
        </Link>

        {token ? (
          <>
            <div className="flex gap-2">
              <input readOnly value={token} className="input-base flex-1 font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
              <button onClick={copy} className="px-3 rounded-lg input-base hover:border-border-strong" aria-label={t("acc.push.copy")}>
                {copied ? <Check size={16} className="text-profit" /> : <Copy size={16} />}
              </button>
            </div>
            <p className="text-xs text-warn mt-2">{t("acc.push.once")}</p>
          </>
        ) : (
          <p className="text-sm mb-1">
            {connected
              ? account.lastPushAt
                ? t("acc.push.connectedAt", { date: fmtDate(account.lastPushAt) })
                : t("acc.push.connected")
              : t("acc.push.notConnected")}
          </p>
        )}

        <ol className="text-xs text-faint mt-4 space-y-1 list-decimal pl-4">
          <li>{t("acc.push.step1")}</li>
          <li>{t("acc.push.step2")}</li>
          <li>{t("acc.push.step3")}</li>
        </ol>

        {error && <p className="text-sm text-loss mt-3">{apiMessage(error, locale)}</p>}

        <div className="flex items-center justify-between mt-5">
          {connected ? (
            <button onClick={revoke} disabled={busy} className="text-sm text-loss hover:underline disabled:opacity-50">
              {t("acc.push.revoke")}
            </button>
          ) : <span />}
          <div className="flex gap-2">
            {!token && (
              <button
                onClick={issue}
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-accent/15 text-accent text-sm hover:bg-accent/25 disabled:opacity-50"
              >
                <KeyRound size={14} />
                {connected ? t("acc.push.reissue") : t("acc.push.issue")}
              </button>
            )}
            <button onClick={onClose} className="px-3 py-1.5 rounded-lg input-base text-sm hover:border-border-strong">
              {t("acc.push.done")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function ExchangeBadge({ exchange }: { exchange: string }) {
  const colors: Record<string, string> = {
    binance: "bg-warn/15 text-warn",
    bybit: "bg-accent/15 text-accent",
    okx: "bg-fg/10 text-fg",
  };
  return (
    <span
      className={`inline-flex h-10 w-10 items-center justify-center rounded-lg font-semibold uppercase text-xs ${
        colors[exchange] ?? "bg-surface-2 text-muted"
      }`}
    >
      {exchange.slice(0, 3)}
    </span>
  );
}

/**
 * Биржа отвергла запрос из-за привязки ключа к IP-адресам (Bybit 10010
 * «Unmatched IP», OKX 50110 и т.п.). Права тут в порядке — дело в whitelist,
 * поэтому такая ошибка не должна показываться как «недостаточно разрешений»
 * (её ловит ключевое слово «API key» из PERMISSION_ERROR_KEYWORDS).
 */
function isIpRestrictionError(error: string): boolean {
  return /unmatched ip|bound ip|ip.{0,24}whitelist|whitelist.{0,24}ip|ip.{0,12}not (?:allowed|in)|10010|50110/i.test(
    error,
  );
}

/**
 * Проверяет, содержит ли текст ошибки признаки проблем с правами API-ключа.
 */
function isPermissionError(error: string): boolean {
  const lower = error.toLowerCase();
  return PERMISSION_ERROR_KEYWORDS.some((kw) => lower.includes(kw.toLowerCase()));
}

/**
 * Компонент для отображения ошибки синхронизации.
 * Если ошибка связана с правами API-ключа — показывает предупреждение
 * со ссылкой на страницу управления API ключами биржи.
 */
function PermissionErrorBanner({
  error,
  exchange,
  isMt,
}: {
  error: string;
  exchange: string;
  isMt: boolean;
}) {
  const { t } = useI18n();
  const isIp = !isMt && isIpRestrictionError(error);
  const isPerm = !isMt && !isIp && isPermissionError(error);

  if (isIp) {
    const name = isExchangeId(exchange) ? SUPPORTED_EXCHANGES[exchange]?.name : exchange;
    const url = isExchangeId(exchange) ? SUPPORTED_EXCHANGES[exchange]?.docsUrl : null;
    return (
      <div className="mt-1 w-full rounded-lg border border-warn/30 bg-warn/5 px-3 py-2 text-xs">
        <div className="flex items-start gap-2">
          <AlertTriangle size={14} className="text-warn shrink-0 mt-0.5" />
          <div className="min-w-0">
            <p className="font-medium text-warn">{t("acc.ipError.title", { name })}</p>
            <p className="text-muted mt-0.5">{t("acc.ipError.body", { name })}</p>
            {url && (
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 mt-1.5 text-accent hover:text-accent/80 underline underline-offset-2"
              >
                {t("acc.ipError.link", { name })}
              </a>
            )}
            <details className="mt-1.5">
              <summary className="cursor-pointer text-faint hover:text-muted text-[11px]">
                {t("acc.ipError.tech")}
              </summary>
              <p className="mt-1 text-faint text-[11px] font-mono break-all">{error}</p>
            </details>
          </div>
        </div>
      </div>
    );
  }

  if (!isPerm) {
    return (
      <span className="text-loss truncate max-w-md" title={error}>
        {error}
      </span>
    );
  }

  const docsUrl = isExchangeId(exchange) ? SUPPORTED_EXCHANGES[exchange]?.docsUrl : null;
  const exchangeName = isExchangeId(exchange) ? SUPPORTED_EXCHANGES[exchange]?.name : exchange;

  return (
    <div className="mt-1 w-full rounded-lg border border-warn/30 bg-warn/5 px-3 py-2 text-xs">
      <div className="flex items-start gap-2">
        <AlertTriangle size={14} className="text-warn shrink-0 mt-0.5" />
        <div className="min-w-0">
          <p className="font-medium text-warn">
            {t("acc.permissionError.title", { name: exchangeName })}
          </p>
          <p className="text-muted mt-0.5">
            {t("acc.permissionError.body", { name: exchangeName })}
          </p>
          {docsUrl && (
            <a
              href={docsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 mt-1.5 text-accent hover:text-accent/80 underline underline-offset-2"
            >
              {t("acc.ipError.link", { name: exchangeName })}
            </a>
          )}
          <details className="mt-1.5">
            <summary className="cursor-pointer text-faint hover:text-muted text-[11px]">
              {t("acc.ipError.tech")}
            </summary>
            <p className="mt-1 text-faint text-[11px] font-mono break-all">{error}</p>
          </details>
        </div>
      </div>
    </div>
  );
}

/**
 * Ход импорта отчёта. Две фазы с разной природой прогресса: отправка файла
 * измерима в байтах, а разбор отчёта на сервере — нет, поэтому там вместо
 * процентов бежит анимированная полоса.
 */
function ImportProgressBar({ prog }: { prog: ImportProg }) {
  const { t } = useI18n();
  const uploading = prog.phase === "upload";
  const pct = prog.total > 0 ? Math.min(100, Math.round((prog.loaded / prog.total) * 100)) : 0;
  return (
    <div className="mt-3">
      <div className="flex items-center justify-between text-xs mb-1.5">
        <span className="inline-flex items-center gap-1.5 text-accent font-medium">
          <Upload size={12} className="animate-pulse" />
          {uploading ? t("acc.mt.import.uploading") : t("acc.mt.import.processing")}
        </span>
        {uploading && <span className="font-mono text-faint tabular-nums">{pct}%</span>}
      </div>
      <div className="h-1.5 w-full rounded-full bg-surface-2 overflow-hidden">
        {uploading ? (
          <div
            className="h-full rounded-full bg-gradient-to-r from-accent/60 to-accent transition-[width] duration-300 ease-out"
            style={{ width: `${pct}%` }}
          />
        ) : (
          // Сервер уже разбирает файл: сколько это займёт, клиент не знает —
          // честнее показать движение без числа, чем выдуманный процент.
          <div className="h-full w-1/3 animate-[importScan_1.2s_ease-in-out_infinite] rounded-full bg-gradient-to-r from-accent/60 to-accent" />
        )}
      </div>
      <style jsx>{`
        @keyframes importScan {
          0% {
            transform: translateX(-100%);
          }
          100% {
            transform: translateX(300%);
          }
        }
      `}</style>
    </div>
  );
}

function ProgressBar({
  done,
  total,
  imported,
  phase,
}: {
  done: number;
  total: number;
  imported: number;
  phase: string | null;
}) {
  const { t } = useI18n();
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
  return (
    <div className="mt-3">
      <div className="flex items-center justify-between text-xs mb-1.5">
        <span className="inline-flex items-center gap-1.5 text-accent font-medium">
          <RefreshCw size={12} className="animate-spin" />
          {phase === "incremental" ? t("acc.sync.incremental") : t("acc.sync.full")}
        </span>
        <span className="font-mono text-faint tabular-nums">
          {done}/{total} {t("acc.sync.pairs")} · {imported} {t("common.trades")} · {pct}%
        </span>
      </div>
      <div className="h-1.5 w-full rounded-full bg-surface-2 overflow-hidden">
        <div
          className="h-full rounded-full bg-gradient-to-r from-accent/60 to-accent transition-[width] duration-500 ease-out"
          style={{ width: `${pct}%` }}
        />
      </div>
      {phase !== "incremental" && (
        <p className="mt-1.5 text-xs text-faint leading-snug">{t("acc.sync.hint")}</p>
      )}
    </div>
  );
}

function StatusPill({ status }: { status: string }) {
  const { t } = useI18n();
  if (status === "error")
    return (
      <span className="inline-flex items-center gap-1 text-xs text-loss">
        <AlertTriangle size={12} /> {t("acc.status.error")}
      </span>
    );
  if (status === "syncing")
    return (
      <span className="inline-flex items-center gap-1 text-xs text-warn">
        <RefreshCw size={12} className="animate-spin" /> {t("acc.status.syncing")}
      </span>
    );
  return (
    <span className="inline-flex items-center gap-1 text-xs text-profit">
      <CheckCircle2 size={12} /> {t("acc.status.ok")}
    </span>
  );
}
