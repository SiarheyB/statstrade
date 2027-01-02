"use client";

import { useDashboardLoad } from "../useDashboardLoad";

import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { ArrowUpDown, ArrowUp, ArrowDown, FileDown, RefreshCw, AlertTriangle, ChevronRight, Layers, Unlink, Minus } from "lucide-react";
import type { SerializedTrade, AccountSummary } from "@/lib/types";
import {
  tradeRR,
  riskPerTradeAmount,
  manualRiskAmount,
  plannedRiskAmount,
  stopRMultiple,
  impliedStopRisk,
  type RiskProfileData,
} from "@/lib/risk";
import { Term } from "@/components/Term";
import { TradeChart } from "@/components/charts.lazy";
import TradeImageCell from "@/components/TradeImageCell";
import ImagePreviewModal from "@/components/ImagePreviewModal";
import { fmtUsd, fmtPct, fmtDuration, fmtDate, fmtPrice, fmtNumSmart, fmtSymbol } from "@/lib/format";
import { downloadCsv, dateStamp } from "@/lib/export";
import SearchSelect from "@/components/SearchSelect";
import { Select } from "@/components/Select";
import { Pagination } from "@/components/Pagination";
import { accountLabel, annotationLabel } from "@/lib/annotations";
import { apiMessage } from "@/lib/i18n/apiMessage";
import { useI18n } from "@/lib/i18n/provider";
import { zonedParts, zonedDateToUtcMs } from "@/lib/timezone";
import { useSync } from "@/components/SyncProvider";
import TradeMergeDialog from "@/components/TradeMergeDialog";
import { buildDisplayRows, isMergeable } from "@/lib/trades/display";
import { findGroupCandidates, validateSelection } from "@/lib/trades/grouping";

const DAY_MS = 24 * 3600 * 1000;

type SortKey = "entryTime" | "exitTime" | "netPnl" | "returnPct" | "durationMs" | "fees";
type Ann = {
  entryPoint: string | null;
  entryType: string | null;
  mistake: string | null;
  pattern: string | null;
  stopLoss: number | null;
  riskAmount: number | null;
  riskPct: number | null;
  breakeven: boolean;
  note: string | null;
};
const PAGE_SIZE = 25;
const UNSET = "__unset__";

// Ответ /api/trades: страница сделок + общее число под пагинацию. symbols
// приходит только на первый запрос (withMeta=1).
type TradesResponse = {
  trades: SerializedTrade[];
  total: number;
  page: number;
  pageSize: number;
  symbols?: string[];
};

type TagOptions = {
  entryPointOptions: string[];
  entryTypeOptions: string[];
  mistakeOptions: string[];
  patternOptions: string[];
};

// Short market label for the table/exports.
function marketShort(market: string) {
  if (market === "spot") return "spot";
  if (market === "forex" || market === "metal" || market === "cfd") return "forex";
  return "futures";
}

export default function TradesPage() {
  const { t, timezone, locale } = useI18n();
  const { anySyncing, completedAt, syncAll, readOnly } = useSync();
  const [data, setData] = useState<TradesResponse | null>(null);
  // Словари фильтров приходят из своих эндпоинтов, а не вместе со сделками:
  // от страницы/фильтров они не зависят и перезапрашивать их незачем.
  const [symbols, setSymbols] = useState<string[]>([]);
  const [accounts, setAccounts] = useState<AccountSummary[]>([]);
  const [options, setOptions] = useState<TagOptions>({
    entryPointOptions: [], entryTypeOptions: [], mistakeOptions: [], patternOptions: [],
  });
  const [ann, setAnn] = useState<Record<string, Ann>>({});
  // Зеркало ann для отложенных сохранений — см. saveAnn.
  const annRef = useRef<Record<string, Ann>>({});
  const [images, setImages] = useState<Record<string, { url: string | null; provider: string | null; publicUrl: string | null }>>({});
  const [cloudConnected, setCloudConnected] = useState(false);
  const [previewTradeId, setPreviewTradeId] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [riskProfiles, setRiskProfiles] = useState<Record<string, RiskProfileData>>({});
  const [accountFilter, setAccountFilter] = useState("all");
  const [symbolFilter, setSymbolFilter] = useState("all");
  const [marketFilter, setMarketFilter] = useState("everything");
  const [sideFilter, setSideFilter] = useState("all");
  const [resultFilter, setResultFilter] = useState("all");
  const [epFilter, setEpFilter] = useState("all");
  const [etFilter, setEtFilter] = useState("all");
  const [mtFilter, setMtFilter] = useState("all");
  const [ptFilter, setPtFilter] = useState("all");
  // Даты в формате "YYYY-MM-DD" из <input type="date">, пустая строка — не задано.
  const [dateFromFilter, setDateFromFilter] = useState("");
  const [dateToFilter, setDateToFilter] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("exitTime");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [page, setPage] = useState(0);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  // Объединение сетки лимиток в одну сделку (см. lib/trades/grouping.ts).
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [mergeOpen, setMergeOpen] = useState(false);
  const [merging, setMerging] = useState(false);
  const [mergeError, setMergeError] = useState<string | null>(null);
  const [chart, setChart] = useState<{ trade: SerializedTrade; x: number; y: number } | null>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  function onTickerEnter(e: React.MouseEvent, tr: SerializedTrade) {
    const x = e.clientX;
    const y = e.clientY;
    if (closeTimer.current) {
      clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
    hoverTimer.current = setTimeout(() => setChart({ trade: tr, x, y }), 250);
  }
  function onTickerLeave() {
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
    // Small grace period so the mouse can travel from the ticker onto the
    // popup itself (e.g. to hover the MFE/MAE term tooltips inside it)
    // without the popup vanishing first.
    closeTimer.current = setTimeout(() => setChart(null), 200);
  }
  function onPopupEnter() {
    if (closeTimer.current) {
      clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  }
  function onPopupLeave() {
    setChart(null);
  }

  // Параметры выборки для сервера. Фильтры, сортировка и страница целиком
  // обслуживаются в БД — раньше страница тянула /api/stats без параметров, то
  // есть ВСЮ историю сделок (плюс ~60 метрик, ни одна из которых тут не нужна),
  // и фильтровала/резала её в браузере ради 25 строк.
  const queryParams = useCallback(
    (over: Record<string, string> = {}) => {
      // "по" включает выбранный день целиком — граница на сервере строгая
      // (exitTime < to), поэтому берём начало СЛЕДУЮЩЕГО дня.
      const dateRange: Record<string, string> = {};
      if (dateFromFilter) {
        const [y, mo, d] = dateFromFilter.split("-").map(Number);
        dateRange.from = new Date(zonedDateToUtcMs(y, mo - 1, d, timezone)).toISOString();
      }
      if (dateToFilter) {
        const [y, mo, d] = dateToFilter.split("-").map(Number);
        dateRange.to = new Date(zonedDateToUtcMs(y, mo - 1, d, timezone) + DAY_MS).toISOString();
      }
      return new URLSearchParams({
        accountId: accountFilter,
        symbol: symbolFilter,
        market: marketFilter,
        side: sideFilter,
        result: resultFilter,
        entryPoint: epFilter,
        entryType: etFilter,
        mistake: mtFilter,
        pattern: ptFilter,
        sort: sortKey,
        dir: sortDir,
        page: String(page),
        pageSize: String(PAGE_SIZE),
        ...dateRange,
        ...over,
      });
    },
    [accountFilter, symbolFilter, marketFilter, sideFilter, resultFilter,
     epFilter, etFilter, mtFilter, ptFilter, sortKey, sortDir, page,
     dateFromFilter, dateToFilter, timezone],
  );

  const haveSymbols = useRef(false);
  const unsaved = useRef(new Map<string, Ann>());
  const saving = useRef(new Set<string>());
  const [failed, setFailed] = useState<string[]>([]);
  const request = useCallback(async (signal: AbortSignal) => {
    const pending = new Set(unsaved.current.keys());
    // Список тикеров для фильтра требует прохода по всем сделкам, поэтому
    // просим его только один раз — пока он ещё не загружен.
    const withMeta: Record<string, string> = !haveSymbols.current ? { withMeta: "1" } : {};
    const res = await fetch(`/api/trades?${queryParams(withMeta)}`, { signal });
    if (!res.ok) throw Error();
    const d: TradesResponse = await res.json();
    if (signal.aborted) return;
    for (const key of unsaved.current.keys()) pending.add(key);
    setData(d);
    setMergeOpen(false);
    setMergeError(null);
    // После смены страницы или фильтров скрытые позиции не должны
    // участвовать в объединении вместе с новым выбором.
    setSelected((prev) => prev.size === 0 ? prev : new Set(
      d.trades.filter((tr) => prev.has(tr.id) && isMergeable(tr)).map((tr) => tr.id),
    ));
    if (d.symbols) {
      haveSymbols.current = d.symbols.length > 0;
      setSymbols(d.symbols);
    }
    // Аннотации накапливаем по мере просмотра страниц: правки ниже пишутся в
    // это же состояние, поэтому затирать его целиком нельзя.
    setAnn((prev) => {
      const next = { ...prev };
      for (const tr of d.trades) {
        if (pending.has(tr.id)) continue;
        next[tr.id] = {
          entryPoint: tr.entryPoint,
          entryType: tr.entryType,
          mistake: tr.mistake,
          pattern: tr.pattern,
          stopLoss: tr.stopLoss,
          riskAmount: tr.riskAmount,
          riskPct: tr.riskPct,
          breakeven: tr.breakeven,
          note: tr.note,
        };
      }
      return next;
    });
    // images (imageUrl/imageProvider overrides) НЕ трогаем на каждый load() —
    // imageOf() и так падает обратно на tr.imageUrl/tr.imageProvider из
    // свежих данных, когда явного оверрайда нет. Сбрасывать его здесь
    // затирало бы только что загруженную ссылку, если load() перезапустится
    // (например, из-за фонового автосинка) сразу после аплоада.
  }, [queryParams]);
  const { loading, failed: loadError, reload: load } = useDashboardLoad(request, { revision: completedAt });

  // Словари тегов и счета живут в своих эндпоинтах и от фильтров не зависят —
  // грузим один раз.
  useEffect(() => {
    (async () => {
      const [settings, accs] = await Promise.all([
        fetch("/api/settings").then((r) => (r.ok ? r.json() : null)).catch(() => null),
        fetch("/api/accounts").then((r) => (r.ok ? r.json() : null)).catch(() => null),
      ]);
      if (settings) setOptions(settings);
      if (Array.isArray(accs)) setAccounts(accs);
    })();
  }, []);

  // Статус подключения облака (Google Drive и/или Яндекс.Диск) — определяет,
  // показывать ли кнопку «Загрузить» или ссылку в настройки в детальной
  // панели сделки. Хватает хотя бы одного подключённого провайдера —
  // /api/trade-images сам выберет, куда грузить (см. PROVIDER_PRIORITY).
  useEffect(() => {
    (async () => {
      if (readOnly) return;
      const [gdrive, ydisk] = await Promise.all([
        fetch("/api/integrations/google-drive").then((r) => (r.ok ? r.json() : null)).catch(() => null),
        fetch("/api/integrations/yandex-disk").then((r) => (r.ok ? r.json() : null)).catch(() => null),
      ]);
      setCloudConnected(gdrive?.connected === true || ydisk?.connected === true);
    })();
  }, [readOnly]);

  function imageOf(tr: SerializedTrade): { url: string | null; provider: string | null; publicUrl: string | null } {
    return tr.id in images
      ? images[tr.id]
      : { url: tr.imageUrl, provider: tr.imageProvider, publicUrl: tr.imagePublicUrl };
  }

  // Risk profiles drive the R-multiple column: when the risk manager is on and a
  // per-trade risk is set, RR = netPnl / configured risk (1R).
  useEffect(() => {
    (async () => {
      const res = await fetch("/api/risk/settings");
      if (res.ok) setRiskProfiles((await res.json()).profiles ?? {});
    })();
  }, []);

  useEffect(() => {
    annRef.current = ann;
  }, [ann]);

  const epOptions = options.entryPointOptions;
  const etOptions = options.entryTypeOptions;
  const mtOptions = options.mistakeOptions;
  const ptOptions = options.patternOptions;

  function annOf(tr: SerializedTrade): Ann {
    return (
      ann[tr.id] ?? {
        entryPoint: tr.entryPoint,
        entryType: tr.entryType,
        mistake: tr.mistake,
        pattern: tr.pattern,
        stopLoss: tr.stopLoss,
        riskAmount: tr.riskAmount,
        riskPct: tr.riskPct,
        breakeven: tr.breakeven,
        note: tr.note,
      }
    );
  }

  // Сохранение аннотации берёт ПАТЧ, а не готовый объект: поля сохраняются с
  // задержкой (NumInput/NoteInput ждут паузу в наборе), и готовый объект —
  // это снимок аннотации на момент НАЧАЛА набора. Человек, который ввёл
  // процент риска и сразу перешёл в соседнее поле суммы, этим снимком затирал
  // свой же процент: сохранение суммы уезжало со старым (пустым) процентом.
  // Поэтому патч накладывается на АКТУАЛЬНОЕ состояние (annRef), а base нужен
  // лишь как начальное значение для строки, которую ещё не правили.
  function saveAnn(tradeKey: string, base: Ann, patch: Partial<Ann>) {
    if (readOnly) return;
    const next = { ...(annRef.current[tradeKey] ?? base), ...patch };
    annRef.current = { ...annRef.current, [tradeKey]: next };
    setAnn((prev) => ({ ...prev, [tradeKey]: next }));
    unsaved.current.set(tradeKey, next);
    void flush(tradeKey);
  }

  // У каждой сделки своя очередь. Пока запрос идёт, объединяем правки в один снимок.
  async function flush(tradeKey: string) {
    if (saving.current.has(tradeKey)) return;
    saving.current.add(tradeKey);
    setFailed((keys) => keys.filter((key) => key !== tradeKey));
    try {
      while (unsaved.current.has(tradeKey)) {
        const snapshot = unsaved.current.get(tradeKey);
        const res = await fetch("/api/annotations", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tradeKey, ...snapshot }),
        });
        if (!res.ok) throw Error();
        if (unsaved.current.get(tradeKey) === snapshot) unsaved.current.delete(tradeKey);
      }
    } catch {
      setFailed((keys) => [...keys, tradeKey]);
    } finally {
      saving.current.delete(tradeKey);
    }
  }

  const balanceOf = (accountId: string): number | null =>
    accounts.find((a) => a.id === accountId)?.balance ?? null;

  // Колонка «Рынок» показывает то, как ПОЛЬЗОВАТЕЛЬ назвал счёт при
  // подключении (например «Bybit» или «MT5 FTMO»), а не тип рынка сделки —
  // "spot"/"perp"/"forex" ничего не говорит о том, у какого брокера/биржи
  // сделка. Тип рынка при этом виден по бирже: crypto-биржа = spot/perp,
  // форекс-счёт = forex/metal/cfd.
  const labelForAccount = (accountId: string): string =>
    accountLabel(accounts.find((a) => a.id === accountId)?.label ?? "—", locale);

  // R сделки. Если у счёта задан 1R, R = P&L / 1R, и берётся он ТОЛЬКО с
  // сервера (tr.rr): там 1R — тот, что действовал на момент закрытия сделки
  // (lib/riskHistory.ts). Пересчёт здесь по текущему профилю переписывал всю
  // историю при каждой смене риска (0.5% → 1% делил R пополам у всех сделок).
  // Без 1R R считается от стопа — это локально, чтобы правка «Стопа» была
  // видна сразу, не дожидаясь перезагрузки.
  // Ручной риск сделки считается тут же, а не берётся с сервера: правка полей
  // «Риск»/«Риск %» должна менять R сразу, как и правка «Стопа».
  // Задан ли 1R риск-менеджером счёта. Это же условие решает, показывать ли
  // ручные поля риска (см. showRiskFields).
  const hasManagedR = (accountId: string): boolean => {
    const prof = riskProfiles[accountId] ?? riskProfiles[""];
    return prof ? riskPerTradeAmount(prof, balanceOf(accountId)) != null : false;
  };

  function rrFor(tr: SerializedTrade, a: Pick<Ann, "stopLoss" | "riskAmount" | "riskPct">): number | null {
    const balance = balanceOf(tr.accountId);
    const manual = manualRiskAmount(a.riskAmount, a.riskPct, balance);
    if (manual != null) return tr.netPnl / manual;
    if (hasManagedR(tr.accountId) && tr.rr != null) return tr.rr;
    return tradeRR(tr, a.stopLoss, riskProfiles, balance);
  }

  // Показывать ли ручные поля риска у этой сделки.
  //
  // Форекс (MT4/MT5) — всегда: там 1R у каждой сделки свой, он зависит от того,
  // как лёг набор объёма, и риск-менеджер этого не знает.
  //
  // Крипта — только пока риск-менеджер счёта НЕ задаёт 1R: он там единый на
  // счёт и настраивается в своём разделе, а два места для одного числа только
  // путали бы. Включили его потом — поля пропадают у НОВЫХ сделок, но
  // остаются там, где значения уже введены: прятать их значило бы молча
  // изменить RR у истории и лишить человека возможности эти цифры исправить.
  const showRiskFields = (tr: SerializedTrade, a: Pick<Ann, "riskAmount" | "riskPct">): boolean =>
    marketShort(tr.market) === "forex" ||
    !hasManagedR(tr.accountId) ||
    a.riskPct != null ||
    a.riskAmount != null;

  // Фильтрация и сортировка выполнены на сервере — здесь только то, что он
  // прислал. Список тегов у строки берём из локального состояния ann, чтобы
  // правка сразу отражалась в UI до перезагрузки страницы.
  const pageRows = data?.trades ?? [];

  // Строки таблицы: объединённая сетка занимает ОДНУ строку с агрегатами, её
  // позиции показываются под описанием при разворачивании (см.
  // lib/trades/display.ts).
  const displayRows = buildDisplayRows(pageRows);

  // Подсказка «похоже на одну сделку»: позиции одного счёта, рынка, инструмента и стороны,
  // прожившие один период непрерывно открытой позиции (см. clusterByFlat).
  // Только подсказка — объединяет по-прежнему человек, автоматически ничего
  // не склеивается. Ищем среди строк ТЕКУЩЕЙ страницы: сетка исполняется
  // подряд и на соседние страницы не разъезжается.
  const candidates = findGroupCandidates(
    pageRows.filter(isMergeable).map((tr) => ({
      id: tr.id,
      accountId: tr.accountId,
      market: tr.market,
      exchange: tr.exchange,
      symbol: tr.symbol,
      side: tr.side,
      lots: tr.lots ?? 0,
      entryTime: new Date(tr.entryTime),
      exitTime: new Date(tr.exitTime),
    })),
  );
  // id сделки → все id её предполагаемой сетки (клик выбирает набор целиком).
  const candidateOf = new Map<string, string[]>();
  for (const set of candidates) {
    const ids = set.map((m) => m.id);
    for (const id of ids) candidateOf.set(id, ids);
  }

  // Выбор позиций для объединения. Ключ — id сделки ("accountId:externalId").
  const selectedTrades = pageRows.filter((tr) => selected.has(tr.id));
  const selection = validateSelection(selectedTrades);
  const reason = !selection.ok && selection.reason !== "tooFew" ? selection.reason : mergeError;
  const mergeMessage =
    reason === "mixedAccounts" || reason === "mixedMarkets" ||
    reason === "mixedSymbols" || reason === "mixedSides"
      ? t(`trades.group.${reason}`)
      : reason === "error" ? t("common.error") : reason ? apiMessage(reason, locale) : null;

  function toggleSelected(id: string) {
    setMergeError(null);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  // Объединить выбранное. Список перезагружаем целиком: меняются и агрегаты
  // группы, и R всех сделок счёта (recomputeRRForAccount на сервере).
  async function mergeSelected() {
    if (!selection.ok) return;
    setMerging(true);
    try {
      const res = await fetch("/api/trades/groups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tradeIds: selectedTrades.map((tr) => tr.id) }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setMergeError(body.error ?? "error");
        setMergeOpen(false);
        return;
      }
      setSelected(new Set());
      setMergeOpen(false);
      await load();
    } finally {
      setMerging(false);
    }
  }

  async function ungroup(groupKey: string) {
    setMerging(true);
    try {
      await fetch(`/api/trades/groups?groupKey=${encodeURIComponent(groupKey)}`, {
        method: "DELETE",
      });
      await load();
    } finally {
      setMerging(false);
    }
  }

  // Листаем скриншоты в пределах открытой страницы таблицы: следующая порция
  // сделок ещё не загружена, а тянуть её из просмотрщика — это уже другая
  // история (и лишние запросы посреди листания).
  const gallery = pageRows
    .map((tr) => ({ trade: tr, url: imageOf(tr).url }))
    .filter((x): x is { trade: SerializedTrade; url: string } => Boolean(x.url));
  const previewIndex = gallery.findIndex((x) => x.trade.id === previewTradeId);
  const preview = previewIndex >= 0 ? { ...gallery[previewIndex], index: previewIndex } : null;
  // По кругу: с последнего скриншота стрелка вправо ведёт к первому.
  function stepPreview(delta: number) {
    setPreviewTradeId((openId) => {
      if (gallery.length === 0) return openId;
      const at = gallery.findIndex((x) => x.trade.id === openId);
      return gallery[(at + delta + gallery.length) % gallery.length].trade.id;
    });
  }
  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  function toggleSort(key: SortKey) {
    if (sortKey === key) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortKey(key);
      setSortDir("desc");
    }
    setPage(0);
  }

  function resultLabel(r: string): string {
    return r === "win" ? t("trades.win") : r === "loss" ? t("trades.loss") : t("trades.breakeven");
  }

  // Выгрузка идёт по ВСЕМУ отфильтрованному набору, а не по текущей странице,
  // поэтому запрашивает его отдельно (all=1) — на экране остаются 25 строк.
  async function exportCsv() {
    setExporting(true);
    let exportRows: SerializedTrade[] = [];
    try {
      const res = await fetch(`/api/trades?${queryParams({ all: "1" })}`);
      if (!res.ok) return;
      exportRows = ((await res.json()) as TradesResponse).trades;
    } catch {
      return;
    } finally {
      setExporting(false);
    }
    const headers = [
      t("trades.col.symbol"), t("trades.col.side"), t("trades.col.market"),
      t("trades.export.open"), t("trades.export.close"), t("trades.export.durationMin"),
      t("trades.col.qty"), t("trades.col.entry"), t("trades.col.exit"), t("trades.col.stop"),
      t("trades.col.riskPct"), t("trades.col.risk"), t("trades.col.rr"), t("trades.export.fee"), t("trades.col.return"), t("trades.col.netPnl"),
      t("trades.export.result"), t("trades.col.pips"), t("trades.col.swap"),
      t("trades.col.pattern"), t("trades.col.entryPoint"),
      t("trades.col.entryType"), t("trades.col.mistake"), t("trades.col.image"),
    ];
    // Выгрузка повторяет экран: объединённая сетка — ОДНА строка с агрегатами,
    // её позиции отдельными строками не идут. Иначе сумма столбца P&L в Excel
    // была бы вдвое больше реальной.
    const rows = buildDisplayRows(exportRows).map((row) => {
      const tr = row.trade;
      const a = annOf(tr);
      const rr = rrFor(tr, a);
      const image = imageOf(tr);
      // publicUrl работает без входа в приложение (см. TradeImageCell/
      // /api/trade-images). Фолбэк на imageUrl — на случай старых записей
      // без publicUrl (загружены до появления этого поля) или для
      // google_drive, где оба поля совпадают; для yandex_disk imageUrl там —
      // наш защищённый сессией прокси-путь, поэтому достраиваем origin,
      // чтобы ссылка хотя бы открывалась (хоть и потребует входа).
      const imageLink =
        image.publicUrl ??
        (image.url ? (image.url.startsWith("/") ? `${window.location.origin}${image.url}` : image.url) : "");
      return [
        fmtSymbol(tr.symbol),
        t(tr.side === "long" ? "dash.long" : "dash.short"),
        t(`dash.${marketShort(tr.market)}`),
        fmtDate(tr.entryTime),
        fmtDate(tr.exitTime),
        Math.round(tr.durationMs / 60000),
        tr.lots != null ? tr.lots.toFixed(2) : tr.qty.toFixed(6),
        tr.entryPrice,
        tr.exitPrice,
        a.stopLoss ?? tr.stopLoss ?? "",
        // Колонки риска повторяют экран: там, где полей не видно (крипта под
        // риск-менеджером), в выгрузке тоже пусто — иначе в CSV всплыл бы риск,
        // которого человек у этой сделки не видел.
        showRiskFields(tr, a) ? a.riskPct ?? "" : "",
        // «Факт» тоже как на экране: введённый руками, а пока его нет —
        // посчитанный из сделки.
        showRiskFields(tr, a)
          ? a.riskAmount ??
            impliedStopRisk({ ...tr, stopLoss: a.stopLoss ?? tr.stopLoss })?.toFixed(2) ??
            ""
          : "",
        rr == null ? "" : rr.toFixed(2),
        tr.fees.toFixed(2),
        tr.returnPct.toFixed(2),
        tr.netPnl.toFixed(2),
        resultLabel(tr.result),
        tr.pips ?? "",
        tr.swap ?? "",
        annotationLabel(a.pattern ?? "", locale),
        annotationLabel(a.entryPoint ?? "", locale),
        annotationLabel(a.entryType ?? "", locale),
        annotationLabel(a.mistake ?? "", locale),
        imageLink,
      ];
    });
    downloadCsv(`trades-${dateStamp()}.csv`, headers, rows);
  }

  const SELECT = "input-base text-sm py-1.5 cursor-pointer";

  return (
    <div className="px-4 sm:px-6 py-5">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <h1 className="text-xl font-semibold">{t("trades.title")}</h1>
          <p className="text-sm text-muted">{t("trades.subtitle", { n: total })}</p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => syncAll()}
            disabled={readOnly || anySyncing}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-accent/15 text-accent text-sm hover:bg-accent/25 disabled:opacity-60"
          >
            <RefreshCw size={14} className={anySyncing ? "animate-spin" : ""} />
            {anySyncing ? t("trades.syncing") : t("trades.syncAll")}
          </button>
          <button
            onClick={exportCsv}
            disabled={exporting}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg input-base text-sm hover:border-border-strong disabled:opacity-60"
          >
            <FileDown size={14} className={exporting ? "animate-pulse" : ""} /> {t("trades.csv")}
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-2 mb-4">
        <Select className={SELECT} value={accountFilter} onChange={(e) => { setAccountFilter(e.target.value); setPage(0); }}>
          <option value="all">{t("trades.allAccounts")}</option>
          {accounts.map((a) => <option key={a.id} value={a.id}>{accountLabel(a.label, locale)}</option>)}
        </Select>
        <SearchSelect
          value={symbolFilter}
          options={symbols}
          allLabel={t("trades.allSymbols")}
          placeholder={t("trades.searchSymbol")}
          renderLabel={fmtSymbol}
          onChange={(v) => { setSymbolFilter(v); setPage(0); }}
        />
        <Select className={SELECT} value={marketFilter} onChange={(e) => { setMarketFilter(e.target.value); setPage(0); }}>
          <option value="everything">{t("dash.allMarketsEverything")}</option>
          <option value="all">{t("dash.allMarkets")}</option>
          <option value="spot">{t("dash.spot")}</option>
          <option value="futures">{t("dash.futures")}</option>
          <option value="forex">{t("dash.forex")}</option>
        </Select>
        <Select className={SELECT} value={sideFilter} onChange={(e) => { setSideFilter(e.target.value); setPage(0); }}>
          <option value="all">{t("trades.allSides")}</option>
          <option value="long">{t("dash.long")}</option>
          <option value="short">{t("dash.short")}</option>
        </Select>
        <Select className={SELECT} value={resultFilter} onChange={(e) => { setResultFilter(e.target.value); setPage(0); }}>
          <option value="all">{t("trades.allResults")}</option>
          <option value="win">{t("trades.win")}</option>
          <option value="loss">{t("trades.loss")}</option>
          <option value="breakeven">{t("trades.breakeven")}</option>
        </Select>
        <Select className={SELECT} value={epFilter} onChange={(e) => { setEpFilter(e.target.value); setPage(0); }}>
          <option value="all">{t("dash.allEntryPoints")}</option>
          {epOptions.map((s) => <option key={s} value={s}>{annotationLabel(s, locale)}</option>)}
          <option value={UNSET}>{t("common.unset")}</option>
        </Select>
        <Select className={SELECT} value={etFilter} onChange={(e) => { setEtFilter(e.target.value); setPage(0); }}>
          <option value="all">{t("dash.allEntryTypes")}</option>
          {etOptions.map((s) => <option key={s} value={s}>{annotationLabel(s, locale)}</option>)}
          <option value={UNSET}>{t("common.unset")}</option>
        </Select>
        <Select className={SELECT} value={ptFilter} onChange={(e) => { setPtFilter(e.target.value); setPage(0); }}>
          <option value="all">{t("dash.allPatterns")}</option>
          {ptOptions.map((s) => <option key={s} value={s}>{annotationLabel(s, locale)}</option>)}
          <option value={UNSET}>{t("common.unset")}</option>
        </Select>
        <Select className={SELECT} value={mtFilter} onChange={(e) => { setMtFilter(e.target.value); setPage(0); }}>
          <option value="all">{t("dash.allMistakes")}</option>
          {mtOptions.map((s) => <option key={s} value={s}>{annotationLabel(s, locale)}</option>)}
          <option value={UNSET}>{t("common.unset")}</option>
        </Select>
        <div className="flex items-center gap-1.5">
          <span className="text-xs text-faint">{t("trades.dateFrom")}</span>
          <input
            type="date"
            className={SELECT}
            value={dateFromFilter}
            max={dateToFilter || undefined}
            onChange={(e) => { setDateFromFilter(e.target.value); setPage(0); }}
          />
          <span className="text-xs text-faint">{t("trades.dateTo")}</span>
          <input
            type="date"
            className={SELECT}
            value={dateToFilter}
            min={dateFromFilter || undefined}
            onChange={(e) => { setDateToFilter(e.target.value); setPage(0); }}
          />
          {(dateFromFilter || dateToFilter) && (
            <button
              type="button"
              className="text-xs text-faint hover:text-fg underline underline-offset-2"
              onClick={() => { setDateFromFilter(""); setDateToFilter(""); setPage(0); }}
            >
              {t("trades.dateClear")}
            </button>
          )}
        </div>
      </div>

      {failed.length > 0 && (
        <div role="alert" className="text-loss">
          {t("settings.saveError")} · {failed.length}{" "}
          <button className="underline" onClick={() => failed.forEach((key) => void flush(key))}>{t("common.save")}</button>
        </div>
      )}
      {loadError ? (
        <button className="text-loss underline" onClick={() => void load()}>{t("common.error")} · {t("trades.title")}</button>
      ) : loading ? (
        <div className="text-sm text-faint">{t("common.loading")}</div>
      ) : total === 0 ? (
        <div className="card p-10 text-center text-muted">{t("trades.empty")}</div>
      ) : (
        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
            {/* table-layout: fixed + ширины столбцов из <colgroup> — без этого
                браузер на широком экране (свободного места в overflow-x-auto
                хватает) пересчитывал ширины КАЖДОГО столбца заново при
                разворачивании строки: у детальной панели своя раскладка
                (grid), и её ширина попадала в тот же auto-layout, что и
                обычные ячейки. На узком экране (ноутбук) свободного места
                нет, перераспределять нечего — поэтому там бага не было видно. */}
            <table className="w-full min-w-[1140px] text-sm table-fixed">
              <colgroup>
                {/* Чекбокс выбора и стрелка разворота живут в ОДНОЙ ячейке.
                    Отдельная колонка под чекбокс в table-fixed растягивалась
                    в широкий пустой столбец: проценты остальных колонок уже
                    дают 100%, и лишняя колонка забирала место сверх этого. */}
                <col className="w-[5%]" />
                <col className="w-[9%]" />
                <col className="w-[4%]" />
                <col className="w-[9%]" />
                <col className="w-[8%]" />
                <col className="w-[8%]" />
                <col className="w-[6%]" />
                <col className="w-[8%]" />
                <col className="w-[8%]" />
                <col className="w-[8%]" />
                <col className="w-[7%]" />
                <col className="w-[8%]" />
                <col className="w-[6%]" />
                <col className="w-[6%]" />
              </colgroup>
              <thead>
                <tr className="text-xs text-muted border-b border-border">
                  <Th />
                  <Th><Term desc={t("trades.colDesc.symbol")}>{t("trades.col.symbol")}</Term></Th>
                  <Th nowrap><Term desc={t("trades.colDesc.side")}>{t("trades.col.side")}</Term></Th>
                  <Th><Term desc={t("trades.colDesc.market")}>{t("trades.col.market")}</Term></Th>
                  <Th sortable onClick={() => toggleSort("entryTime")} active={sortKey === "entryTime"}><Term desc={t("trades.colDesc.entryTime")}>{t("trades.col.open")}</Term></Th>
                  <Th sortable onClick={() => toggleSort("exitTime")} active={sortKey === "exitTime"}><Term desc={t("trades.colDesc.close")}>{t("trades.col.close")}</Term></Th>
                  <Th sortable onClick={() => toggleSort("durationMs")} active={sortKey === "durationMs"}><Term desc={t("trades.colDesc.duration")}>{t("trades.col.duration")}</Term></Th>
                  <Th right><Term desc={t("trades.colDesc.qty")}>{t("trades.col.qty")}</Term></Th>
                  <Th right><Term desc={t("trades.colDesc.entry")}>{t("trades.col.entry")}</Term></Th>
                  <Th right><Term desc={t("trades.colDesc.exit")}>{t("trades.col.exit")}</Term></Th>
                  <Th right sortable onClick={() => toggleSort("returnPct")} active={sortKey === "returnPct"}><Term name="Return">{t("trades.col.return")}</Term></Th>
                  <Th right sortable onClick={() => toggleSort("netPnl")} active={sortKey === "netPnl"}><Term desc={t("trades.colDesc.netPnl")}>{t("trades.col.netPnl")}</Term></Th>
                  <Th right sortable onClick={() => toggleSort("fees")} active={sortKey === "fees"}><Term name="Fees">{t("trades.col.fees")}</Term></Th>
                  <Th right><Term name="RR">{t("trades.col.rr")}</Term></Th>
                </tr>
              </thead>
              <tbody>
                {displayRows.map((row) => {
                  const tr = row.trade;
                  // Объединённая сетка: строка несёт агрегаты, а её позиции
                  // показываются под описанием при разворачивании.
                  const isGroup = tr.isGroup === true;
                  const a = annOf(tr);
                  const rr = rrFor(tr, a);
                  // Факт риска, посчитанный из самой сделки: подставляется,
                  // пока сумма не введена руками (см. impliedStopRisk).
                  const impliedRisk = impliedStopRisk({
                    ...tr,
                    stopLoss: a.stopLoss ?? tr.stopLoss,
                  });
                  // Помеченная безубытком сделка в списке не красится в минус:
                  // деньги остались настоящими, но это не стоп, и красный
                  // цвет читался бы как ещё один убыток подряд.
                  const be = a.breakeven;
                  const moneyTone = (v: number) =>
                    be ? "text-muted" : v >= 0 ? "text-profit" : "text-loss";
                  const expanded = expandedId === tr.id;
                  const mergeable = !readOnly && isMergeable(tr);
                  return (
                    <Fragment key={tr.id}>
                    <tr
                      data-trade-id={tr.id}
                      onClick={() => setExpandedId(expanded ? null : tr.id)}
                      className={`cursor-pointer border-b border-border last:border-0 hover:bg-surface-2/50 ${expanded ? "bg-surface-2/40" : ""}`}
                    >
                      <td className={`pl-2 pr-1 py-2 text-faint border-l-2 ${tr.side === "long" ? "border-l-profit/60" : "border-l-loss/60"}`}>
                        <span className="flex items-center gap-1.5">
                          {/* Клик по чекбоксу не должен разворачивать строку. */}
                          <span onClick={(e) => e.stopPropagation()} className="flex w-3.5 shrink-0 items-center">
                            {mergeable && (
                              <input
                                type="checkbox"
                                checked={selected.has(tr.id)}
                                onChange={() => toggleSelected(tr.id)}
                                aria-label={t("trades.group.merge")}
                                className="cursor-pointer accent-[var(--color-accent)]"
                              />
                            )}
                          </span>
                          <ChevronRight size={14} className={`shrink-0 transition ${expanded ? "rotate-90 text-fg" : ""}`} />
                        </span>
                      </td>
                      <td className="px-1.5 py-2 font-medium">
                        {/* flex-wrap: колонка фиксированной ширины, на узком экране
                            значок «×N» уходит на вторую строку, а не наезжает
                            на соседний столбец (Л/Ш). */}
                        <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                          {rr != null && rr < -1 && (
                            <span className="inline-flex shrink-0" title={t("trades.riskWarning")}>
                              <AlertTriangle size={14} className="text-loss" />
                            </span>
                          )}
                          <span
                            className="border-b border-dotted border-faint/50 [overflow-wrap:anywhere]"
                            onMouseEnter={(e) => onTickerEnter(e, tr)}
                            onMouseLeave={onTickerLeave}
                          >
                            {fmtSymbol(tr.symbol)}
                          </span>
                          {be && (
                            <span
                              title={t("trades.be.hint")}
                              className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border-strong bg-surface-2 px-1.5 py-0.5 text-[10px] font-semibold text-muted"
                            >
                              <Minus size={9} />
                              {t("trades.be.badge")}
                            </span>
                          )}
                          {isGroup && (
                            <span
                              className="inline-flex items-center gap-1 rounded bg-accent/15 px-1.5 py-0.5 text-[10px] text-accent"
                              title={t("trades.group.members", { n: tr.memberCount ?? 0 })}
                            >
                              <Layers size={11} />×{tr.memberCount ?? 0}
                            </span>
                          )}
                          {/* Подсказка: позиция похожа на часть одной сетки.
                              Клик отмечает весь набор — дальше как обычно,
                              через диалог подтверждения. */}
                          {!isGroup && candidateOf.has(tr.id) && (
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                setMergeError(null);
                                setSelected(new Set(candidateOf.get(tr.id)));
                              }}
                              title={t("trades.group.candidate")}
                              className="inline-flex shrink-0 items-center text-faint/70 hover:text-accent"
                            >
                              <Layers size={12} />
                            </button>
                          )}
                        </span>
                      </td>
                      <td className="px-1.5 py-2"><SideBadge side={tr.side} /></td>
                      <td className="px-1.5 py-2 text-xs text-muted truncate" title={labelForAccount(tr.accountId)}>
                        {labelForAccount(tr.accountId)}
                      </td>
                      <td className="px-1.5 py-2 text-muted whitespace-nowrap text-center leading-tight">
                        <div>{fmtDate(tr.entryTime)}</div>
                        <div className="text-[10px] text-muted">{fmtTime(tr.entryTime, timezone)}</div>
                      </td>
                      <td className="px-1.5 py-2 text-muted whitespace-nowrap text-center leading-tight">
                        <div>{fmtDate(tr.exitTime)}</div>
                        <div className="text-[10px] text-muted">{fmtTime(tr.exitTime, timezone)}</div>
                      </td>
                      <td className="px-1.5 py-2 text-muted">{fmtDuration(tr.durationMs)}</td>
                      <td className="px-1.5 py-2 text-right tabular-nums text-[13px] [overflow-wrap:anywhere] text-muted">{tr.lots != null ? fmtNumSmart(tr.lots, 2) : fmtNumSmart(tr.qty, 4)}</td>
                      <td className="px-1.5 py-2 text-right tabular-nums text-[13px] [overflow-wrap:anywhere] text-muted">{fmtPrice(tr.entryPrice)}</td>
                      <td className="px-1.5 py-2 text-right tabular-nums text-[13px] [overflow-wrap:anywhere] text-muted">{fmtPrice(tr.exitPrice)}</td>
                      <td className={`px-1.5 py-2 text-right tabular-nums text-[13px] [overflow-wrap:anywhere] ${moneyTone(tr.returnPct)}`}>{fmtPct(tr.returnPct)}</td>
                      <td className={`px-1.5 py-2 text-right tabular-nums text-[13px] [overflow-wrap:anywhere] font-medium ${moneyTone(tr.netPnl)}`}>{fmtUsd(tr.netPnl, { sign: true })}</td>
                      <td className="px-1.5 py-2 text-right tabular-nums text-[13px] [overflow-wrap:anywhere] text-muted">{fmtUsd(tr.fees)}</td>
                      <td className={`px-1.5 py-2 text-right tabular-nums text-[13px] [overflow-wrap:anywhere] ${rr == null ? "text-faint" : moneyTone(rr)}`}>{fmtRR(rr)}</td>
                    </tr>
                    {expanded && (
                      <tr className="border-b border-border bg-surface-2/20">
                        <td colSpan={14} className="px-4 py-4">
                          {isGroup && (
                            <div className="mb-3 flex flex-wrap items-center gap-3 rounded-lg border border-accent/30 bg-accent/5 px-3 py-2 text-xs">
                              <span className="inline-flex items-center gap-1.5 text-accent">
                                <Layers size={13} />
                                {t("trades.group.badge")} · {t("trades.group.members", { n: tr.memberCount ?? 0 })}
                              </span>
                              {/* Разброс стопов показывается всегда, когда он был:
                                  по нему видно, насколько точен R группы. */}
                              {tr.stopSpread != null && tr.stopSpread > 0 && (
                                <span className="text-faint">
                                  {t("trades.group.stopsRange", {
                                    min: fmtPrice(tr.stopMin ?? 0),
                                    max: fmtPrice(tr.stopMax ?? 0),
                                  })}
                                </span>
                              )}
                              <button
                                onClick={() => ungroup(tr.id)}
                                disabled={readOnly || merging}
                                className="ml-auto inline-flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-muted hover:text-fg disabled:opacity-50"
                              >
                                <Unlink size={12} />
                                {t("trades.group.ungroup")}
                              </button>
                            </div>
                          )}
                          <fieldset disabled={readOnly} className="min-w-0">
                          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                            {tr.lots != null && (
                              <>
                                <DetailField label={t("trades.col.pips")}>
                                  <span className={`text-sm tabular-nums ${(tr.pips ?? 0) >= 0 ? "text-profit" : "text-loss"}`}>
                                    {tr.pips != null ? tr.pips.toFixed(1) : "—"}
                                  </span>
                                </DetailField>
                                <DetailField label={t("trades.col.swap")}>
                                  <span className="text-sm tabular-nums text-muted">{fmtUsd(tr.swap ?? 0, { sign: true })}</span>
                                </DetailField>
                              </>
                            )}
                            <DetailField label={t("trades.col.stop")}>
                              <NumInput value={a.stopLoss} onSave={(v) => saveAnn(tr.id, a, { stopLoss: v })} />
                            </DetailField>
                            {/* Риск сделки — ДВА НЕЗАВИСИМЫХ поля, не две записи
                                одной величины: процент это план (он и есть 1R),
                                сумма — сколько реально легло в стоп по набранному
                                объёму. Пересчитывать их друг из друга нельзя —
                                тогда пропадёт ровно то расхождение, ради которого
                                факт и вводится (см. lib/risk.ts). */}
                            {showRiskFields(tr, a) && (
                              <>
                            <DetailField
                              label={
                                <Term desc={t("trades.colDesc.riskPct")}>
                                  {t("trades.col.riskPct")}
                                </Term>
                              }
                            >
                              <NumInput
                                value={a.riskPct}
                                onSave={(v) => saveAnn(tr.id, a, { riskPct: v })}
                              />
                            </DetailField>
                            <DetailField
                              label={
                                <Term desc={t("trades.colDesc.risk")}>
                                  {t("trades.col.risk")}
                                </Term>
                              }
                            >
                              {/* Пусто — подставляем расчёт из самой сделки
                                  (impliedStopRisk), он же стоит плейсхолдером.
                                  Введённое руками всегда главнее расчёта. */}
                              <NumInput
                                value={a.riskAmount}
                                placeholder={impliedRisk != null ? "≈ " + fmtUsd(impliedRisk) : "—"}
                                onSave={(v) => saveAnn(tr.id, a, { riskAmount: v })}
                              />
                              <RiskPlanHint trade={tr} ann={a} balance={balanceOf(tr.accountId)} />
                            </DetailField>
                              </>
                            )}
                            {/* Выход в безубыток — решение человека, а не стоп.
                                Меняет только КАТЕГОРИЮ результата: деньги
                                остаются как есть (lib/analytics/breakeven.ts). */}
                            <DetailField
                              label={
                                <Term desc={t("trades.colDesc.breakeven")}>
                                  {t("trades.col.result")}
                                </Term>
                              }
                            >
                              <label
                                className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 cursor-pointer select-none ${
                                  a.breakeven
                                    ? "border-profit bg-profit/10"
                                    : "border-border bg-surface-2"
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={a.breakeven}
                                  onChange={(e) => saveAnn(tr.id, a, { breakeven: e.target.checked })}
                                  className="accent-profit h-4 w-4"
                                />
                                <span className="text-xs">{t("trades.be.toggle")}</span>
                              </label>
                            </DetailField>
                            <DetailField label={t("trades.col.entryPoint")}>
                              <AnnSelect value={a.entryPoint} options={epOptions} onChange={(v) => saveAnn(tr.id, a, { entryPoint: v })} />
                            </DetailField>
                            <DetailField label={t("trades.col.pattern")}>
                              <AnnSelect value={a.pattern} options={ptOptions} onChange={(v) => saveAnn(tr.id, a, { pattern: v })} />
                            </DetailField>
                            <DetailField label={t("trades.col.entryType")}>
                              <AnnSelect value={a.entryType} options={etOptions} onChange={(v) => saveAnn(tr.id, a, { entryType: v })} />
                            </DetailField>
                            <DetailField label={t("trades.col.mistake")}>
                              <AnnSelect value={a.mistake} options={mtOptions} onChange={(v) => saveAnn(tr.id, a, { mistake: v })} />
                            </DetailField>
                            {!readOnly && <DetailField label={t("trades.col.image")}>
                              <TradeImageCell
                                tradeKey={tr.id}
                                symbol={tr.symbol}
                                entryTime={tr.entryTime}
                                result={tr.result}
                                pattern={a.pattern}
                                imageUrl={imageOf({ ...tr, id: tr.id }).url}
                                connected={cloudConnected}
                                onUploaded={(url, provider, publicUrl) => setImages((prev) => ({ ...prev, [tr.id]: { url, provider, publicUrl } }))}
                                onDeleted={() => setImages((prev) => ({ ...prev, [tr.id]: { url: null, provider: null, publicUrl: null } }))}
                                onPreview={() => setPreviewTradeId(tr.id)}
                              />
                            </DetailField>}
                          </div>
                          <div className="mt-4">
                            <div className="text-xs text-faint mb-1">{t("trades.comment")}</div>
                            <NoteInput value={a.note} onSave={(v) => saveAnn(tr.id, a, { note: v })} />
                          </div>
                          </fieldset>
                          {/* Позиции, свёрнутые в эту сделку — как в отчёте
                              брокера. Отдельной таблицей под описанием: в самом
                              списке сделок сетка занимает одну строку. */}
                          {row.members.length > 0 && (
                            <div className="mt-4">
                              <div className="mb-1.5 flex items-center gap-1.5 text-xs text-faint">
                                <Layers size={12} />
                                {t("trades.group.members", { n: row.members.length })}
                              </div>
                              <div className="overflow-x-auto rounded-lg border border-border">
                                <table className="w-full text-xs">
                                  <thead>
                                    <tr className="text-faint border-b border-border">
                                      <th className="px-3 py-1.5 text-left font-normal">{t("trades.col.open")}</th>
                                      <th className="px-3 py-1.5 text-left font-normal">{t("trades.col.close")}</th>
                                      <th className="px-3 py-1.5 text-right font-normal">{t("trades.col.qty")}</th>
                                      <th className="px-3 py-1.5 text-right font-normal">{t("trades.col.entry")}</th>
                                      <th className="px-3 py-1.5 text-right font-normal">{t("trades.col.exit")}</th>
                                      <th className="px-3 py-1.5 text-right font-normal">{t("trades.col.stop")}</th>
                                      <th className="px-3 py-1.5 text-right font-normal">{t("trades.col.netPnl")}</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {row.members.map((m) => (
                                      <tr key={m.id} className="border-b border-border last:border-0">
                                        <td className="px-3 py-1.5 whitespace-nowrap text-muted">
                                          {fmtDate(m.entryTime)} {fmtTime(m.entryTime, timezone)}
                                        </td>
                                        <td className="px-3 py-1.5 whitespace-nowrap text-muted">
                                          {fmtDate(m.exitTime)} {fmtTime(m.exitTime, timezone)}
                                        </td>
                                        <td className="px-3 py-1.5 text-right tabular-nums text-muted">
                                          {m.lots != null ? fmtNumSmart(m.lots, 2) : fmtNumSmart(m.qty, 4)}
                                        </td>
                                        <td className="px-3 py-1.5 text-right tabular-nums text-muted">{fmtPrice(m.entryPrice)}</td>
                                        <td className="px-3 py-1.5 text-right tabular-nums text-muted">{fmtPrice(m.exitPrice)}</td>
                                        <td className="px-3 py-1.5 text-right tabular-nums text-faint">
                                          {m.stopLoss != null ? fmtPrice(m.stopLoss) : "—"}
                                        </td>
                                        <td className={`px-3 py-1.5 text-right tabular-nums ${m.netPnl >= 0 ? "text-profit" : "text-loss"}`}>
                                          {fmtUsd(m.netPnl, { sign: true })}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-end px-3 py-2.5 text-sm border-t border-border">
            <Pagination
              page={page + 1}
              totalPages={totalPages}
              onChange={(p) => setPage(p - 1)}
              prevLabel={t("common.back")}
              nextLabel={t("common.next")}
              pageAriaLabel={t("trades.page", { p: page + 1, total: totalPages })}
            />
          </div>
        </div>
      )}

      {/* Панель выбора показывает причину, если объединение невозможно. */}
      {selected.size > 0 && (
        <div className="fixed bottom-4 left-1/2 z-40 -translate-x-1/2 rounded-xl border border-border bg-surface px-4 py-2.5 shadow-xl">
          <div className="flex items-center gap-3 text-sm">
            <span className="text-muted">{t("trades.group.selected", { n: selected.size })}</span>
            <button
              onClick={() => { setMergeError(null); setMergeOpen(true); }}
              disabled={!selection.ok}
              title={mergeMessage ?? undefined}
              className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 font-medium text-white disabled:opacity-50"
            >
              <Layers size={14} />
              {t("trades.group.merge")}
            </button>
            <button
              onClick={() => { setSelected(new Set()); setMergeError(null); }}
              className="text-muted hover:text-fg"
            >
              {t("trades.group.clear")}
            </button>
          </div>
          {mergeMessage && (
            <div role="status" className="mt-1.5 text-xs text-loss">{mergeMessage}</div>
          )}
        </div>
      )}

      {mergeOpen && selection.ok && (
        <TradeMergeDialog
          trades={selectedTrades}
          busy={merging}
          onConfirm={mergeSelected}
          onCancel={() => setMergeOpen(false)}
        />
      )}

      {/* Floating trade chart on ticker hover */}
      {chart && (
        <div
          className="fixed z-50"
          style={{
            left: Math.max(8, Math.min(chart.x + 16, window.innerWidth - 372)),
            top: Math.max(8, Math.min(chart.y + 16, window.innerHeight - 330)),
          }}
          onMouseEnter={onPopupEnter}
          onMouseLeave={onPopupLeave}
        >
          <div className="rounded-xl border border-border-strong bg-surface p-3 w-[360px] max-w-[calc(100vw-16px)] shadow-2xl">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-sm font-medium">{fmtSymbol(chart.trade.symbol)}</span>
              <SideBadge side={chart.trade.side} />
            </div>
            <TradeChart trade={{ ...chart.trade, stopLoss: annOf(chart.trade).stopLoss }} />
            <div className="mt-2 flex items-center justify-between text-xs">
              <span className="text-muted">
                {fmtDate(chart.trade.entryTime)} {fmtTime(chart.trade.entryTime, timezone)} → {fmtDate(chart.trade.exitTime)} {fmtTime(chart.trade.exitTime, timezone)}
              </span>
              <span className={chart.trade.netPnl >= 0 ? "text-profit" : "text-loss"}>
                {fmtUsd(chart.trade.netPnl, { sign: true })}
              </span>
            </div>
          </div>
        </div>
      )}

      {preview && (
        // Без key: пересоздание модалки при листании выкидывало её из
        // полноэкранного режима. Зум сбрасывается внутри по смене url.
        <ImagePreviewModal
          url={preview.url}
          caption={`${fmtSymbol(preview.trade.symbol)} · ${fmtDate(preview.trade.exitTime)}`}
          position={{ index: preview.index + 1, total: gallery.length }}
          onPrev={gallery.length > 1 ? () => stepPreview(-1) : undefined}
          onNext={gallery.length > 1 ? () => stepPreview(1) : undefined}
          onClose={() => setPreviewTradeId(null)}
        />
      )}
    </div>
  );
}

function AnnSelect({
  value,
  options,
  onChange,
}: {
  value: string | null;
  options: string[];
  onChange: (v: string | null) => void;
}) {
  const { locale } = useI18n();
  const opts = value && !options.includes(value) ? [value, ...options] : options;
  return (
    <Select
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value || null)}
      className="input-base text-xs py-1 cursor-pointer w-full"
    >
      <option value="">—</option>
      {opts.map((o) => (
        <option key={o} value={o}>{annotationLabel(o, locale)}</option>
      ))}
    </Select>
  );
}

// One labelled control in the expanded trade-detail panel.
// Строка под полем «Риск, $»: план из процента, факт из поля и во что это
// выльется на стопе. Без неё два числа рядом выглядят противоречием («почему
// 1% — это 9.95, а не 10?»), а весь смысл пары как раз в их расхождении.
function RiskPlanHint({
  trade,
  ann,
  balance,
}: {
  trade: SerializedTrade;
  ann: Pick<Ann, "riskAmount" | "riskPct" | "stopLoss">;
  balance: number | null;
}) {
  const { t } = useI18n();
  const planned = plannedRiskAmount(ann.riskPct, balance);
  if (planned == null) return null;
  // Введённый факт главнее расчётного — человек мог знать про свой стоп то,
  // чего нет в отчёте брокера.
  const implied = impliedStopRisk({ ...trade, stopLoss: ann.stopLoss ?? trade.stopLoss });
  const actual = ann.riskAmount ?? implied;
  // Комиссия у форекса лежит отдельно (commission/swap), у крипты — в fees.
  const fees = trade.commission ?? trade.fees;
  const stopR = stopRMultiple({
    riskAmount: actual,
    plannedR: planned,
    fees,
    swap: trade.swap ?? 0,
  });
  return (
    <div className="mt-1 text-[11px] leading-tight text-faint">
      {/* Колонка узкая, и строка переносится. Переносить её можно только между
          частями: разорванное пополам «стоп ≈ −0.88R» читается как мусор. */}
      <span className="whitespace-nowrap">
        {t("trades.risk.plan", { amount: fmtUsd(planned) })}
      </span>
      {/* Сам факт тут не повторяется: введённый стоит в поле выше, расчётный —
          там же плейсхолдером. Подсказка добавляет то, чего в полях нет. */}
      {stopR != null && (
        <>
          {" "}
          <span className="whitespace-nowrap text-loss/80">
            {"· "}
            {t("trades.risk.onStop", { r: stopR.toFixed(2) })}
          </span>
        </>
      )}
    </div>
  );
}

function DetailField({
  label,
  children,
}: {
  label: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div className="text-xs text-faint mb-1">{label}</div>
      {children}
    </div>
  );
}

// Free-text comment for a trade. Debounced auto-save while typing, plus an
// immediate commit on blur; the prop→draft sync is suppressed while focused.
function NoteInput({
  value,
  onSave,
}: {
  value: string | null;
  onSave: (v: string | null) => void;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(value ?? "");
  const focused = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!focused.current) setDraft(value ?? "");
  }, [value]);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  function commit(raw: string) {
    const next = raw.trim() || null;
    if (next !== (value ?? null)) onSave(next);
  }

  return (
    <textarea
      value={draft}
      rows={3}
      maxLength={2000}
      placeholder={t("trades.commentPlaceholder")}
      onFocus={() => {
        focused.current = true;
      }}
      onChange={(e) => {
        const v = e.target.value;
        setDraft(v);
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => commit(v), 700);
      }}
      onBlur={() => {
        focused.current = false;
        if (timer.current) clearTimeout(timer.current);
        commit(draft);
      }}
      className="input-base w-full text-sm resize-y"
    />
  );
}

function parseStop(raw: string): number | null {
  const x = Number(raw.trim().replace(",", "."));
  return Number.isFinite(x) && x > 0 ? x : null;
}

// Поле положительного числа (стоп, риск в деньгах, риск в процентах). Saves
// reliably: debounced auto-save while typing, plus an immediate commit on blur /
// Enter. The prop→draft sync is suppressed while the field is focused so
// auto-save never clobbers in-progress input.
function NumInput({
  value,
  onSave,
  placeholder = "—",
}: {
  value: number | null;
  onSave: (v: number | null) => void;
  placeholder?: string;
}) {
  const [draft, setDraft] = useState(value != null ? String(value) : "");
  const focused = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!focused.current) setDraft(value != null ? String(value) : "");
  }, [value]);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  function commit(raw: string) {
    const next = parseStop(raw);
    if (next !== value) onSave(next);
    return next;
  }

  return (
    <input
      type="text"
      inputMode="decimal"
      value={draft}
      placeholder={placeholder}
      maxLength={20}
      onFocus={() => {
        focused.current = true;
      }}
      onChange={(e) => {
        const v = e.target.value;
        setDraft(v);
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => commit(v), 600);
      }}
      onBlur={() => {
        focused.current = false;
        if (timer.current) clearTimeout(timer.current);
        const next = commit(draft);
        setDraft(next != null ? String(next) : "");
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
      }}
      className="input-base text-xs py-1 w-full text-right"
    />
  );
}

function Th({
  children,
  right,
  sortable,
  active,
  onClick,
  nowrap,
}: {
  children?: React.ReactNode;
  nowrap?: boolean;
  right?: boolean;
  sortable?: boolean;
  active?: boolean;
  onClick?: () => void;
}) {
  return (
    <th
      onClick={onClick}
      className={`px-2 py-2.5 font-medium align-bottom ${right ? "text-right" : "text-left"} ${sortable ? "cursor-pointer select-none hover:text-fg" : ""} ${active ? "text-accent" : ""}`}
    >
      <span className={`inline-flex max-w-full items-center gap-1 ${right ? "flex-row-reverse" : ""}`}>
        <span className={nowrap ? "whitespace-nowrap" : "min-w-0"}>{children}</span>
        {sortable && <ArrowUpDown size={12} className="shrink-0" />}
      </span>
    </th>
  );
}

function SideBadge({ side }: { side: string }) {
  const { locale } = useI18n();
  const long = side === "long";
  const label = locale === "ru" ? (long ? "Л" : "Ш") : (long ? "L" : "S");
  return (
    <span className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-xs font-medium ${long ? "bg-profit/15 text-profit" : "bg-loss/15 text-loss"}`}>
      {long ? <ArrowUp size={12} /> : <ArrowDown size={12} />}
      <Term name={long ? "Long" : "Short"}>{label}</Term>
    </span>
  );
}

function fmtRR(rr: number | null): string {
  if (rr == null) return "—";
  return `${rr > 0 ? "+" : ""}${rr.toFixed(2)}R`;
}

function fmtTime(iso: string, tz: string): string {
  const { h, mi } = zonedParts(new Date(iso).getTime(), tz);
  return `${String(h).padStart(2, "0")}:${String(mi).padStart(2, "0")}`;
}
