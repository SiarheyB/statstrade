"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Copy, Trash2, Check, AlertTriangle } from "lucide-react";
import { accountLabel as displayAccount } from "@/lib/annotations";
import { apiMessage } from "@/lib/i18n/apiMessage";
import { useI18n } from "@/lib/i18n/provider";
import { Select } from "@/components/Select";

type Link = {
  id: string;
  token: string;
  label: string | null;
  createdAt: string;
  lastViewedAt: string | null;
  // null = ссылка показывает сделки всех счетов сразу.
  accountId: string | null;
  // Границы периода в ISO; null с любой стороны = граница не задана.
  periodFrom: string | null;
  periodTo: string | null;
  // Когда ссылка перестанет открываться; null = бессрочная.
  expiresAt: string | null;
};
type FeatureValue = { enabled: boolean; maxLinksPerUser: number };
type Account = { id: string; label: string; exchange: string };

// Значение пункта «все биржи» в выпадающем списке: пустая строка, а не null —
// у <select> значения всегда строки.
const ALL_ACCOUNTS = "";

// Единицы срока жизни ссылки (см. TTL_UNITS в lib/mentorShare.ts).
const TTL_UNITS = ["forever", "hours", "days"] as const;
type TtlUnit = (typeof TTL_UNITS)[number];


async function load() {
  const [featureRes, linksRes, accountsRes] = await Promise.all([
    fetch("/api/features?key=mentorMode"),
    fetch("/api/share-links"),
    fetch("/api/accounts"),
  ]);
  const [config, items, accounts] = await Promise.all([
    featureRes.ok ? featureRes.json() : null,
    linksRes.ok ? linksRes.json() : null,
    accountsRes.ok ? accountsRes.json() : null,
  ]);
  return { config, items, accounts };
}

export default function MentorShareSettings() {
  const { t, locale } = useI18n();
  const [feature, setFeature] = useState<FeatureValue | null>(null);
  const [links, setLinks] = useState<Link[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [accountId, setAccountId] = useState(ALL_ACCOUNTS);
  const [periodFrom, setPeriodFrom] = useState("");
  const [periodTo, setPeriodTo] = useState("");
  const [ttlUnit, setTtlUnit] = useState<TtlUnit>("forever");
  // Значение держим строкой: пустое поле в процессе ввода — это нормально.
  const [ttlValue, setTtlValue] = useState("24");
  // «Сейчас» берём после монтирования, а не в рендере: на сервере время своё,
  // и предпросмотр даты разошёлся бы с клиентским при гидратации. Раз в минуту
  // обновляем, чтобы «истекает» вовремя сменилось на «истекла».
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const apply = useCallback(function apply({ config, items, accounts }: Awaited<ReturnType<typeof load>>) {
    if (config) setFeature(config.value);
    if (items) setLinks(items.links ?? []);
    if (accounts) setAccounts(Array.isArray(accounts) ? accounts : []);
    setNow(Date.now());
  }, []);

  // Когда истечёт ссылка, если создать её прямо сейчас, — показываем сразу,
  // чтобы «102 дня» не пришлось считать в уме.
  const expiryPreview = useMemo(() => {
    const n = Number(ttlValue);
    if (now === null || !Number.isFinite(n) || n < 1) return "—";
    const ms = ttlUnit === "hours" ? n * 3_600_000 : n * 86_400_000;
    return new Date(now + ms).toLocaleString(locale);
  }, [now, ttlUnit, ttlValue, locale]);

  const expired = (l: Link) => l.expiresAt !== null && now !== null && new Date(l.expiresAt).getTime() <= now;

  // Подпись срока жизни в списке: «бессрочная», «истекает …» или «истекла …».
  function expiryLabel(l: Link): string {
    if (!l.expiresAt) return t("mentor.ttl.forever");
    const at = new Date(l.expiresAt);
    return t(expired(l) ? "mentor.expiredAt" : "mentor.expiresAt", { date: at.toLocaleString(locale) });
  }

  // Подпись периода: «01.06.2026 — 30.06.2026», «с 01.06.2026», «по 30.06.2026»
  // или «всё время», если границ нет.
  function periodLabel(l: Link): string {
    const from = l.periodFrom ? new Date(l.periodFrom).toLocaleDateString(locale) : null;
    // Конец хранится как начало следующих суток — показываем выбранный день.
    const to = l.periodTo ? new Date(new Date(l.periodTo).getTime() - 86_400_000).toLocaleDateString(locale) : null;
    if (from && to) return `${from} — ${to}`;
    if (from) return t("mentor.periodFromOnly", { date: from });
    if (to) return t("mentor.periodToOnly", { date: to });
    return t("mentor.periodAll");
  }

  // Подпись счёта в списке ссылок: «Основной · BYBIT». Счёт могли удалить
  // после создания ссылки — тогда честно говорим, что его больше нет.
  function accountLabel(id: string | null): string {
    if (!id) return t("mentor.allAccounts");
    const a = accounts.find((x) => x.id === id);
    return a ? `${displayAccount(a.label, locale)} · ${a.exchange.toUpperCase()}` : t("mentor.accountGone");
  }

  useEffect(() => {
    let active = true;
    load().then(result => { if (active) apply(result); }).catch(() => {});
    return () => { active = false; };
  }, [apply]);

  if (!feature?.enabled) return null;

  async function create() {
    setBusy(true);
    try {
      const res = await fetch("/api/share-links", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          label: label.trim() || undefined,
          accountId: accountId || undefined,
          periodFrom: periodFrom || undefined,
          periodTo: periodTo || undefined,
          ...(ttlUnit === "forever" ? {} : { ttlUnit, ttlValue: Number(ttlValue) }),
        }),
      });
      if (res.ok) {
        setLabel("");
        setAccountId(ALL_ACCOUNTS);
        setPeriodFrom("");
        setPeriodTo("");
        setTtlUnit("forever");
        setTtlValue("24");
        apply(await load());
      } else {
        alert(apiMessage((await res.json()).error ?? t("mentor.error"), locale));
      }
    } catch {
      alert(t("common.error"));
    } finally {
      setBusy(false);
    }
  }

  async function revoke(id: string) {
    if (!confirm(t("mentor.confirmRevoke"))) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/share-links?id=${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Link revocation failed");
      apply(await load());
    } catch {
      alert(t("common.error"));
    } finally {
      setBusy(false);
    }
  }

  async function copy(link: Link) {
    const url = `${window.location.origin}/share/${link.token}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(link.id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      alert(t("mentor.copyError"));
    }
  }

  return (
    <div className="card p-5 mb-5">
      <p className="text-xs text-faint">{t("mentor.whatIsShown")}</p>

      <div className="flex items-start gap-2 rounded-lg border border-warn/30 bg-warn/10 px-3 py-2.5 mt-3 mb-4 text-xs text-muted">
        <AlertTriangle size={14} className="text-warn shrink-0 mt-0.5" />
        <span>{t("mentor.securityWarning")}</span>
      </div>

      <label className="text-xs text-faint block mb-1">{t("mentor.accountFieldLabel")}</label>
      <Select
        value={accountId}
        onChange={(e) => setAccountId(e.target.value)}
        className="input-base w-full px-3 py-1.5 text-sm mb-1"
      >
        <option value={ALL_ACCOUNTS}>{t("mentor.allAccounts")}</option>
        {accounts.map((a) => (
          <option key={a.id} value={a.id}>
            {displayAccount(a.label, locale)} · {a.exchange.toUpperCase()}
          </option>
        ))}
      </Select>
      <p className="text-xs text-faint mb-3">{t("mentor.accountFieldHint")}</p>

      <label className="text-xs text-faint block mb-1">{t("mentor.periodFieldLabel")}</label>
      <div className="flex items-center gap-2 mb-1">
        <input
          type="date"
          value={periodFrom}
          // Календарь «по» не даёт выбрать дату раньше начала — иначе ссылка
          // получилась бы заведомо пустой.
          max={periodTo || undefined}
          onChange={(e) => setPeriodFrom(e.target.value)}
          aria-label={t("mentor.periodFrom")}
          className="input-base flex-1 min-w-0 px-3 py-1.5 text-sm"
        />
        <span className="text-xs text-faint shrink-0">—</span>
        <input
          type="date"
          value={periodTo}
          min={periodFrom || undefined}
          onChange={(e) => setPeriodTo(e.target.value)}
          aria-label={t("mentor.periodTo")}
          className="input-base flex-1 min-w-0 px-3 py-1.5 text-sm"
        />
        {(periodFrom || periodTo) && (
          <button
            onClick={() => {
              setPeriodFrom("");
              setPeriodTo("");
            }}
            title={t("mentor.periodClear")}
            className="input-base px-2 py-1.5 text-xs text-muted hover:text-fg shrink-0"
          >
            {t("mentor.periodClear")}
          </button>
        )}
      </div>
      <p className="text-xs text-faint mb-3">{t("mentor.periodFieldHint")}</p>

      <label className="text-xs text-faint block mb-1">{t("mentor.ttlFieldLabel")}</label>
      <div className="flex flex-wrap items-center gap-2 mb-1">
        {/* Сегментированный переключатель: три режима видны сразу, без
            раскрывающегося списка — выбор из трёх пунктов прятать незачем. */}
        <div className="inline-flex rounded-lg border border-border p-0.5">
          {TTL_UNITS.map((unit) => (
            <button
              key={unit}
              type="button"
              onClick={() => setTtlUnit(unit)}
              className={`px-3 py-1 text-sm rounded-md transition-colors ${
                ttlUnit === unit ? "bg-accent/15 text-accent" : "text-muted hover:text-fg"
              }`}
            >
              {t(`mentor.ttl.${unit}`)}
            </button>
          ))}
        </div>
        {ttlUnit !== "forever" && (
          <input
            type="number"
            min={1}
            max={ttlUnit === "hours" ? 8760 : 3650}
            value={ttlValue}
            onChange={(e) => setTtlValue(e.target.value)}
            aria-label={t(`mentor.ttl.${ttlUnit}`)}
            className="input-base w-24 px-3 py-1.5 text-sm"
          />
        )}
      </div>
      <p className="text-xs text-faint mb-3">
        {ttlUnit === "forever" ? t("mentor.ttlHintForever") : t("mentor.ttlPreview", { date: expiryPreview })}
      </p>

      <label className="text-xs text-faint block mb-1">{t("mentor.labelFieldLabel")}</label>
      <div className="flex items-center gap-2 mb-1">
        <input
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder={t("mentor.labelPlaceholder")}
          className="input-base flex-1 px-3 py-1.5 text-sm"
          maxLength={80}
        />
        <button
          onClick={create}
          disabled={busy || links.length >= (feature.maxLinksPerUser ?? 5)}
          title={t("mentor.createHint")}
          className="input-base px-3 py-1.5 text-sm hover:border-border-strong disabled:opacity-50"
        >
          {t("mentor.create")}
        </button>
      </div>
      <p className="text-xs text-faint mb-1">{t("mentor.labelFieldHint")}</p>
      <p className="text-xs text-faint mb-3">
        {t("mentor.limitNote", { n: links.length, max: feature.maxLinksPerUser ?? 5 })}
      </p>

      <div className="space-y-2">
        {links.map((l) => (
          <div key={l.id} className="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm">
            <div className="min-w-0">
              <div className="truncate">{l.label || t("mentor.unlabeled")}</div>
              <div className="text-xs text-faint truncate">
                {accountLabel(l.accountId)} · {periodLabel(l)}
              </div>
              <div className={`text-xs truncate ${expired(l) ? "text-loss" : "text-faint"}`}>
                {expiryLabel(l)}
              </div>
              <div className="text-xs text-faint">
                {l.lastViewedAt ? t("mentor.lastViewed", { date: new Date(l.lastViewedAt).toLocaleString(locale) }) : t("mentor.neverViewed")}
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button onClick={() => copy(l)} className="input-base p-1.5 text-muted hover:text-fg" title={t("mentor.copy")}>
                {copiedId === l.id ? <Check size={14} className="text-profit" /> : <Copy size={14} />}
              </button>
              <button onClick={() => revoke(l.id)} className="input-base p-1.5 text-muted hover:text-loss" title={t("mentor.revoke")}>
                <Trash2 size={14} />
              </button>
            </div>
          </div>
        ))}
        {links.length === 0 && <p className="text-xs text-faint">{t("mentor.empty")}</p>}
        {links.length > 0 && <p className="text-[11px] text-faint pt-1">{t("mentor.iconsLegend")}</p>}
      </div>
    </div>
  );
}
