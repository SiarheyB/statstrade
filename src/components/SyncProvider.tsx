"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { apiMessage } from "@/lib/i18n/apiMessage";
import { useI18n } from "@/lib/i18n/provider";

// Live per-account scan progress, mirrored from the chunked sync endpoint.
export type SyncProg = { done: number; total: number; imported: number; phase: string | null };

/**
 * Ход импорта отчёта MetaTrader.
 *
 * `upload` — файл уходит на сервер, процент известен точно; `processing` —
 * сервер разбирает отчёт и пишет сделки, сколько это займёт заранее не
 * известно, поэтому фаза показывается «бегущей» полосой без процентов.
 */
export type ImportProg = { phase: "upload" | "processing"; loaded: number; total: number };

type SyncAccount = {
  id: string;
  source: string;
  autoSync: boolean;
  syncIntervalMinutes: number;
  syncStatus: string;
  lastSyncAt: string | null;
};

type Ctx = {
  readOnly: boolean;
  progress: Record<string, SyncProg>;
  /** Импорты отчётов, идущие прямо сейчас, по id аккаунта. */
  importing: Record<string, ImportProg>;
  importReport: (accountId: string, file: File) => Promise<void>;
  syncing: Record<string, boolean>;
  anySyncing: boolean;
  // Bumped (to Date.now()) whenever any account scan finishes, so pages can
  // refetch their data once new fills have landed.
  completedAt: number;
  notice: string | null;
  setNotice: (n: string | null) => void;
  syncAccount: (id: string, rescan?: boolean) => Promise<void>;
  syncAll: () => Promise<void>;
};

const SyncCtx = createContext<Ctx | null>(null);

export function useSync(): Ctx {
  const c = useContext(SyncCtx);
  if (!c) throw new Error("useSync must be used within <SyncProvider>");
  return c;
}

const isMt = (s: string) => s === "mt4" || s === "mt5";

// Drives chunked exchange syncs from a single place that lives in the dashboard
// layout — so a running scan keeps advancing while the user navigates between
// dashboard pages (the loop no longer dies when the accounts page unmounts).
// Also runs a lightweight client-side scheduler that kicks off due auto-syncs
// (and resumes interrupted scans) while any dashboard page is open.
export default function SyncProvider({ children, autoSync = true, readOnly = false }: { children: React.ReactNode; autoSync?: boolean; readOnly?: boolean }) {
  const { t, locale } = useI18n();
  const [progress, setProgress] = useState<Record<string, SyncProg>>({});
  const [importing, setImporting] = useState<Record<string, ImportProg>>({});
  const [syncing, setSyncing] = useState<Record<string, boolean>>({});
  const [completedAt, setCompletedAt] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  // Account ids whose chunk loop is currently running in this tab.
  const running = useRef<Set<string>>(new Set());

  const syncAccount = useCallback(
    async (id: string, rescan = false) => {
      if (running.current.has(id)) return;
      running.current.add(id);
      setSyncing((s) => ({ ...s, [id]: true }));
      const post = (body: object) =>
        fetch(`/api/accounts/${id}/sync`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
      try {
        let res = await post({ rescan });
        let data = await res.json();
        let guard = 0;
        while (res.ok && data.status === "syncing" && guard < 500) {
          guard++;
          setProgress((p) => ({
            ...p,
            [id]: { done: data.done, total: data.total, imported: data.imported, phase: data.phase },
          }));
          res = await post({});
          data = await res.json();
        }
        setProgress((p) => {
          const next = { ...p };
          delete next[id];
          return next;
        });
        if (!res.ok) setNotice(apiMessage(data.error ?? t("settings.saveError"), locale));
        else setNotice(t("acc.notice.scanned", { imported: data.imported ?? 0, total: data.total ?? 0 }));
      } catch {
        // Network blip — leave the partial scan to resume on the next tick.
      } finally {
        running.current.delete(id);
        setSyncing((s) => {
          const next = { ...s };
          delete next[id];
          return next;
        });
        setCompletedAt(Date.now());
      }
    },
    [t, locale],
  );

  /**
   * Импорт отчёта MetaTrader. Живёт здесь, а не на странице счетов, ровно по
   * той же причине, что и синк: провайдер смонтирован в layout дашборда, и
   * загрузка продолжается, когда пользователь уходит на другую страницу — на
   * самой странице запрос обрывался бы вместе с её размонтированием.
   *
   * XMLHttpRequest, а не fetch: нужен прогресс ОТПРАВКИ файла, а fetch его не
   * отдаёт (upload-стримы в браузерах пока недоступны без ReadableStream-дуплекса).
   */
  const importReport = useCallback(
    (accountId: string, file: File) =>
      new Promise<void>((resolve) => {
        if (importing[accountId]) return resolve();
        setImporting((s) => ({ ...s, [accountId]: { phase: "upload", loaded: 0, total: file.size } }));

        const fd = new FormData();
        fd.append("file", file);
        const xhr = new XMLHttpRequest();
        xhr.open("POST", `/api/accounts/${accountId}/import`);

        xhr.upload.onprogress = (e) => {
          if (!e.lengthComputable) return;
          setImporting((s) => ({
            ...s,
            [accountId]: { phase: "upload", loaded: e.loaded, total: e.total },
          }));
        };
        // Файл ушёл целиком — дальше сервер разбирает отчёт и пишет сделки.
        xhr.upload.onload = () => {
          setImporting((s) => ({
            ...s,
            [accountId]: { phase: "processing", loaded: file.size, total: file.size },
          }));
        };

        // Сообщение собираем из ненулевых кусков: «обновлено сделок: 0» —
        // это шум. И отдельная фраза на случай, когда отчёт не принёс ничего
        // нового: раньше в этой ситуации писалось «0 сделок», и выглядело это
        // как сбой импорта, а не как «всё уже загружено».
        const importSummary = (d: { imported?: number; updated?: number; skipped?: number }) => {
          const added = d.imported ?? 0;
          const updated = d.updated ?? 0;
          const unchanged = d.skipped ?? 0;
          const parts: string[] = [];
          if (added > 0) parts.push(t("acc.mt.importAdded", { n: added }));
          if (updated > 0) parts.push(t("acc.mt.importUpdated", { n: updated }));
          if (parts.length === 0) return t("acc.mt.importNothing");
          if (unchanged > 0) parts.push(t("acc.mt.importUnchanged", { n: unchanged }));
          return parts.join(" · ");
        };

        const finish = (message: string | null) => {
          setImporting((s) => {
            const next = { ...s };
            delete next[accountId];
            return next;
          });
          if (message) setNotice(message);
          setCompletedAt(Date.now());
          resolve();
        };

        xhr.onload = () => {
          let data: { error?: string; imported?: number; updated?: number; skipped?: number } = {};
          try {
            data = JSON.parse(xhr.responseText);
          } catch {
            // Пустой или битый ответ — сообщение ниже всё равно осмысленное.
          }
          finish(
            xhr.status >= 200 && xhr.status < 300
              ? importSummary(data)
              : (apiMessage(data.error ?? t("settings.saveError"), locale)),
          );
        };
        xhr.onerror = () => finish(t("settings.saveError"));
        xhr.onabort = () => finish(null);
        xhr.send(fd);
      }),
    [importing, t, locale],
  );

  const syncAll = useCallback(async () => {
    const res = await fetch("/api/accounts?sync=1");
    if (!res.ok) return;
    const accs = (await res.json()) as SyncAccount[];
    const ids = accs.filter((a) => !isMt(a.source)).map((a) => a.id);
    await Promise.all(ids.map((id) => syncAccount(id)));
  }, [syncAccount]);

  // Client-side scheduler: while a dashboard page is open, resume any scan that
  // was already in progress and start due auto-syncs at their configured
  // interval (the server cron can't fire often enough on its own).
  useEffect(() => {
    if (!autoSync) return;
    let cancelled = false;
    let pending = false;
    // Видели ли на прошлом тике незаконченный скан. Пока он идёт, тик — это не
    // опрос, а ДВИГАТЕЛЬ: сканирование биржи идёт порциями, и каждый чанк
    // запускает именно он (см. syncStatus === "syncing" ниже). Если глушить
    // такой тик по document.hidden, начатый импорт замирает, стоит человеку
    // уйти на другую вкладку, — и не двигается, пока он не вернётся.
    let scanInProgress = false;

    async function tick() {
      // Свёрнутую или фоновую вкладку не дёргаем — так же, как страницы
      // графиков. Провайдер живёт в layout кабинета, то есть тик шёл раз в
      // минуту с ЛЮБОЙ открытой страницы, включая забытую в другой вкладке.
      // Просроченный авто-синк от этого не теряется: он определяется по
      // lastSyncAt, и следующий тик после возврата его поднимет.
      // Исключение — незаконченный скан: его надо доводить до конца.
      if (pending || (document.hidden && !scanInProgress)) return;
      pending = true;
      try {
        const res = await fetch("/api/accounts?sync=1");
        if (!res.ok || cancelled) return;
        const accs = (await res.json()) as SyncAccount[];
        if (cancelled) return;
        const now = Date.now();
        scanInProgress = accs.some((a) => !isMt(a.source) && a.syncStatus === "syncing");
        for (const a of accs) {
          if (isMt(a.source) || running.current.has(a.id)) continue;
          const lastMs = a.lastSyncAt ? new Date(a.lastSyncAt).getTime() : 0;
          const due =
            a.syncStatus === "syncing" ||
            (a.autoSync && (!lastMs || now - lastMs >= a.syncIntervalMinutes * 60_000));
          if (due) void syncAccount(a.id);
        }
      } catch {
        // ignore — retried on the next tick
      } finally {
        pending = false;
      }
    }
    void tick();
    const iv = setInterval(tick, 60_000);
    return () => {
      cancelled = true;
      clearInterval(iv);
    };
  }, [syncAccount, autoSync]);

  // Переход между страницами дашборда импорт переживает (провайдер живёт в
  // layout), а вот перезагрузка или закрытие вкладки его оборвёт — на этот
  // случай браузер спросит подтверждение.
  useEffect(() => {
    if (Object.keys(importing).length === 0) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      // Текст своим сообщением браузеры давно не показывают, но сам факт
      // непустого returnValue включает системный диалог.
      e.returnValue = t("acc.mt.import.leaveWarning");
      return e.returnValue;
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [importing, t]);

  const anySyncing = Object.keys(syncing).length > 0;

  return (
    <SyncCtx.Provider
      value={{
        readOnly,
        progress,
        importing,
        importReport,
        syncing,
        anySyncing,
        completedAt,
        notice,
        setNotice,
        syncAccount,
        syncAll,
      }}
    >
      {children}
    </SyncCtx.Provider>
  );
}
