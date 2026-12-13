"use client";
import dynamic from "next/dynamic";
import {
  useEffect,
  useRef,
  useState,
  useMemo,
  useSyncExternalStore,
  useEffectEvent,
} from "react";
import {
  Activity,
  ChartCandlestick,
  Settings2,
  Layers,
  Link2,
  BookOpen,
  Moon,
  PanelRight,
  RotateCcw,
  Star,
  Sun,
  Undo2,
  Redo2,
  History,
  Lock,
  Eye,
  Maximize2,
  Minimize2,
  X,
} from "lucide-react";
import { useFeed, useQuotes } from "./feed";
import {
  chartLink,
  fromLink,
  position,
  fmt,
  frames,
  chartView,
  updateView,
  studies,
  venues,
  crossed,
  drawing,
  type Settings,
  type Drawing,
  type Venue,
  type Frame,
} from "./market";
import { usePriceAlerts } from "./PriceAlerts";
import ChartSettings from "./ChartSettings";
import StylePicker from "./StylePicker";
import LayoutPicker from "./LayoutPicker";
import ChartGrid from "./ChartGrid";
import { areaAt, layoutFor } from "./layouts";
import "./platform.css";

const PriceChart = dynamic(() => import("./PriceChart"), { ssr: false });
const compact = new Intl.NumberFormat("en", { notation: "compact" });

const empty: Drawing[] = [];
const noStudies: Settings["indicators"] = [];
import DrawingToolbar from "./DrawingToolbar";
import DrawingEditor from "./DrawingEditor";
import { belongsTo, cloneDrawing, onChart, reorder } from "./drawingOptions";
import {
  isDrawing,
  pointCount,
  shortcuts as drawingKeys,
  isText,
  isPath,
  symbols,
  brushes,
  names,
  type Kind,
  type Tool,
} from "./drawingTools";
import { shapes } from "./drawingLayer";
function toggle<T>(arr: T[], v: T) {
  return arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v];
}

const subscribe = () => () => {};
type TerminalProps = {
  settings: Settings;
  persist: (settings: Settings) => void;
  busy?: boolean;
};
export default function Terminal(props: TerminalProps) {
  const ready = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  return ready ? (
    <Workspace {...props} />
  ) : (
    <div className="ts-terminal">Загрузка терминала…</div>
  );
}
type FeedStatus = {
  key: string;
  price?: number;
  streaming: boolean;
  failed: boolean;
};
type Trigger = { key: string; items: Drawing[] };
type Instrument = Pick<Settings, "symbol" | "venue">;
type Group = Instrument & { key: string; indices: number[] };
function ChartGroup({
  group,
  intervals,
  active,
  report,
  marks,
  trigger,
  children,
}: {
  group: Group;
  intervals: Frame[];
  active: number;
  report: (state: FeedStatus) => void;
  marks: Drawing[];
  trigger: (event: Trigger) => void;
  children: (data: ReturnType<typeof useFeed>) => React.ReactNode;
}) {
  const data = useFeed(
    group.venue,
    group.symbol,
    group.indices.map((i) => intervals[i]),
  );
  // One stream per instrument, even when the user selects another pane.
  const quote = group.indices
    .map((i) => data?.series[intervals[i]]?.at(-1)?.close)
    .find((v) => v != null);
  const previous = useRef<number | undefined>(undefined);
  const watch = useEffectEvent((price: number) => {
    const was = previous.current;
    previous.current = price;
    if (was === undefined) return;
    const items = marks.filter(
      (d) => d.kind === "Сигнал" && crossed(was, price, d.a.price),
    );
    if (items.length) trigger({ key: group.key, items });
  });
  useEffect(() => {
    if (quote) watch(quote);
  }, [quote]);
  const selected = group.indices.includes(active);
  const frame = intervals[active];
  const price = data?.series[frame]?.at(-1)?.close;
  const streaming = !!data?.streaming,
    failed = !!data?.errors.includes(frame);
  useEffect(() => {
    if (selected)
      report({ key: group.key + "/" + frame, price, streaming, failed });
  }, [selected, group.key, frame, price, streaming, failed, report]);
  return children(data);
}
function Workspace({
  settings: initialSettings,
  persist,
  busy,
}: TerminalProps) {
  const [savedSettings, save] = useState<Settings>(() =>
    fromLink(location.search, initialSettings),
  );
  const [direction, trend] = useState("all");
  const [turnover, minimum] = useState("");
  const [config, configure] = useState(false);
  const [toolsOpen, settings] = useState(false);
  const [name, rename] = useState("");
  const [cursor] = useState(() => new EventTarget());
  const [tool, choose] = useState<Tool>("Курсор"),
    [points, setPoints] = useState<Drawing["a"][]>([]);
  const anchor = points[0];
  const [image, setImage] = useState<string>();
  const [noIndicators, hideStudies] = useState(false);
  const clearPoints = () => setPoints([]);
  const [showList, list] = useState(() => window.innerWidth > 760),
    [watch, watchOnly] = useState(false);
  const [search, filter] = useState(""),
    [sort, order] = useState<"turnover" | "change" | "symbol">("turnover");
  const [reverse, flip] = useState(false);
  function sortBy(field: typeof sort) {
    flip(field === sort ? !reverse : false);
    order(field);
  }
  const [showStudies, menu] = useState(false),
    [reset, fit] = useState(0),
    [message, notify] = useState("");
  const [selection, selectMark] = useState<Drawing>();
  const [details, configureDrawing] = useState<Drawing>();
  const cloneOffset = useRef<((price: number) => number | undefined) | null>(
    null,
  );
  const clipboard = useRef<Drawing | null>(null);
  const [label, setLabel] = useState("");
  const [hidden, hide] = useState(false);
  const [pane, setPane] = useState(0);
  const [expanded, expand] = useState(false);
  const active = pane < savedSettings.count ? pane : 0;
  const instruments = savedSettings.intervals.map(
    (_, i) =>
      (!savedSettings.sync.instrument && savedSettings.instruments[i]) || {
        venue: savedSettings.venue,
        symbol: savedSettings.symbol,
      },
  );
  const s = { ...savedSettings, ...instruments[active] };
  const view = chartView(s, active);
  const zoom = expanded && s.count > 1;
  const layout = layoutFor(s.count, s.arrangement);
  const intervals = s.intervals.slice(0, s.count);
  const frameMenu = useRef<HTMLDivElement>(null);
  const activeFrame = intervals[active];
  useEffect(() => {
    frameMenu.current
      ?.querySelector('[aria-pressed="true"]')
      ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [activeFrame]);
  const groups = new Map<string, Group>();
  intervals.forEach((_, i) => {
    const instrument = instruments[i];
    const key = instrument.venue + "/" + instrument.symbol;
    const group = groups.get(key) ?? { ...instrument, key, indices: [] };
    group.indices.push(i);
    groups.set(key, group);
  });
  const market = useQuotes(s.venue);
  function activate(i: number) {
    if (i !== active) {
      selectMark(undefined);
      if (
        instruments[i].symbol !== s.symbol ||
        instruments[i].venue !== s.venue
      ) {
        clearPoints();
        notify("");
      }
    }
    setPane(i);
  }
  const key = s.venue + "/" + s.symbol,
    marks = s.marks[key] ?? empty;
  const chosen =
    selection &&
    marks.includes(selection) &&
    onChart(selection, active, activeFrame, s.activeLayout)
      ? selection
      : undefined;
  function insert(item: Drawing) {
    if (s.lockDrawings) return;
    const copy = {
      ...item,
      locked: false,
      hidden: false,
      pane: item.pane === undefined ? undefined : active,
      layoutName:
        item.layoutName === undefined ? undefined : (s.activeLayout ?? ""),
      visibleFrames: item.visibleFrames?.includes(activeFrame)
        ? item.visibleFrames
        : undefined,
    };
    update([...marks, copy]);
    hide(false);
    choose("Курсор");
    clearPoints();
    selectMark(copy);
  }
  function duplicate(item: Drawing) {
    insert(cloneDrawing(item, cloneOffset.current?.(item.a.price)));
  }
  function copyDrawing(item: Drawing) {
    clipboard.current = item;
    void navigator.clipboard
      ?.writeText?.("TradeStats.Drawing:" + JSON.stringify(item))
      .catch(() => {});
  }
  function edit(item?: Drawing, next?: Drawing, clone = false) {
    if (s.lockDrawings) return;
    if (item && !marks.includes(item)) return;
    if (item && next && item !== next) {
      if (clone) {
        insert(next);
        return;
      }
      update(marks.map((m) => (m === item ? next : m)));
      selectMark(next);
    } else selectMark(item);
  }
  function remove(item: Drawing) {
    if (item.locked || s.lockDrawings) return;
    update(marks.filter((m) => m !== item));
  }
  async function share() {
    try {
      await navigator.clipboard.writeText(
        chartLink(location.href, {
          ...s,
          intervals: [intervals[active], ...s.intervals.slice(1)],
        }),
      );
      notify("Ссылка на инструмент скопирована");
    } catch {
      notify("Нет доступа к буферу обмена");
    }
  }
  const [status, report] = useState<FeedStatus>();
  const data =
    status?.key === key + "/" + intervals[active] ? status : undefined;
  const current = data?.price;
  const { show: showPriceAlert, popups } = usePriceAlerts();
  const pendingAlerts = useRef<Trigger[]>([]);
  function patch(delta: Partial<Settings>) {
    const next = { ...savedSettings, ...delta };
    if (
      (delta.symbol || delta.intervals || delta.instruments) &&
      location.search.includes("pair=")
    )
      window.history.replaceState(
        window.history.state,
        "",
        chartLink(location.href, { ...next, ...next.instruments[0] }),
      );
    save(next);
    persist(next);
  }
  const [history, setHistory] = useState<{
    key: string;
    past: Drawing[][];
    future: Drawing[][];
  }>({ key: "", past: [], future: [] });
  const { past, future } =
    history.key === key ? history : { past: [], future: [] };
  function update(items: Drawing[]) {
    selectMark(undefined);
    setHistory({
      key,
      past: [...past.slice(-49), marks],
      future: [],
    });
    patch({ marks: { ...s.marks, [key]: items } });
  }
  const undoable = past.length > 0 || (!!marks.length && !marks.at(-1)?.locked);
  function undo(redo = false) {
    if (s.lockDrawings) return;
    const target = redo ? future.at(-1) : (past.at(-1) ?? marks.slice(0, -1));
    if (!target || (!redo && !undoable)) return;
    selectMark(undefined);
    setHistory({
      key,
      past: redo ? [...past, marks] : past.slice(0, -1),
      future: redo ? future.slice(0, -1) : [...future, marks],
    });
    patch({ marks: { ...s.marks, [key]: target } });
  }

  function setFrame(frame: Frame) {
    change({
      intervals: s.intervals.map((old, j) =>
        s.sync.interval || active === j ? frame : old,
      ),
    });
  }
  function toggleSync(option: keyof Settings["sync"]) {
    const sync = { ...s.sync, [option]: !s.sync[option] };

    const delta: Partial<Settings> = { sync };
    if (option === "instrument") {
      delta.instruments = sync.instrument ? [] : instruments;
      delta.symbol = s.symbol;
      delta.venue = s.venue;
      clearPoints();
      selectMark(undefined);
    }
    if (option === "interval" && sync.interval)
      delta.intervals = s.intervals.map(() => intervals[active]);
    patch(delta);
  }
  function change(delta: Partial<Settings>) {
    if (delta.sync?.instrument) {
      delta = { ...delta, venue: s.venue, symbol: s.symbol, instruments: [] };
    } else if (delta.symbol && !s.sync.instrument) {
      const chosen = { venue: delta.venue ?? s.venue, symbol: delta.symbol };
      delta = {
        instruments: instruments.map((old, i) => (i === active ? chosen : old)),
        ...(active === 0 ? chosen : {}),
      };
    }
    selectMark(undefined);
    if (
      delta.activeLayout !== undefined &&
      delta.activeLayout !== s.activeLayout
    )
      setHistory({ key: "", past: [], future: [] });
    if (delta.count !== undefined) {
      expand(false);
      if (active >= delta.count) activate(0);
    }
    choose("Курсор");
    clearPoints();
    notify("");
    patch(delta);
  }
  function trigger(event: Trigger) {
    // All panes which crossed a level in the same tick share a single save.
    pendingAlerts.current.push(event);
    if (pendingAlerts.current.length === 1)
      queueMicrotask(() => check(pendingAlerts.current.splice(0)));
  }
  function check(events: Trigger[]) {
    const remaining = { ...s.marks };
    const messages: string[] = [];
    for (const event of events) {
      const drawings = remaining[event.key] ?? empty;
      const fired = drawings.filter((d) => event.items.includes(d));
      if (!fired.length) continue;
      const [venue, symbol] = event.key.split("/");
      const text =
        symbol + " пересёк " + fired.map((d) => fmt(d.a.price)).join(", ");
      showPriceAlert(venue, text, true);
      messages.push(venue + " · " + text);
      remaining[event.key] = drawings.filter((d) => !fired.includes(d));
      if (history.key === event.key)
        setHistory({ key: "", past: [], future: [] });
    }
    if (messages.length) {
      const text = messages.join(" · ");
      patch({ marks: remaining });
      if (
        s.notifications &&
        "Notification" in window &&
        Notification.permission === "granted"
      ) {
        try {
          new Notification("Сработало ценовое оповещение", { body: text });
        } catch {}
      }
    }
  }
  async function requestAlerts() {
    if (
      s.notifications &&
      "Notification" in window &&
      Notification.permission === "default"
    )
      try {
        await Notification.requestPermission();
      } catch {
        /* The in-app popup is independent of browser permission. */
      }
  }
  function selectTool(name: Tool) {
    choose(name);
    selectMark(undefined);
    clearPoints();
    notify("");
    setLabel("");
    setImage(undefined);
  }
  function add(mark: Drawing) {
    const pane = s.linkDrawings || mark.kind === "Сигнал" ? undefined : active;
    const saved = {
      ...mark,
      pane,
      layoutName: mark.kind === "Сигнал" ? undefined : (s.activeLayout ?? ""),
    };
    update([...marks, saved]);
    if (mark.kind === "Сигнал") {
      showPriceAlert(s.venue, s.symbol + " · " + fmt(mark.a.price), false);
      void requestAlerts();
    }
    hide(false);
    clearPoints();
    notify("");
    if (!s.repeatTool) {
      selectTool("Курсор");
      if (mark.kind !== "Сигнал") selectMark(saved);
    }
    return saved;
  }
  function quick(kind: "Сигнал" | "Уровень", a: Drawing["a"]) {
    const saved = add({ kind, a });
    selectTool("Курсор");
    if (kind === "Уровень") selectMark(saved);
    if (kind === "Уровень")
      notify("Уровень · " + s.symbol + " · " + fmt(a.price));
  }
  function finish(tool: Kind, pts: Drawing["a"][], fixed?: Drawing["fixed"]) {
    const [a, b, ...extra] = pts;
    if (!a) return;
    const mark: Drawing = {
      kind: tool,
      a,
      b,
      extra: extra.length ? extra : undefined,
      rr: s.rr,
      fixed,
      text:
        isText(tool) || symbols.some((t) => t === tool)
          ? label.trim()
          : undefined,
      image: tool === "Изображение" ? image : undefined,
    };
    if (tool === "Изображение" && !image) {
      notify("Выберите изображение");
      return;
    }
    if (isText(tool) && !mark.text) {
      notify("Введите текст подписи");
      return;
    }
    if (
      (tool === "Публикация X" || tool === "Идея TradingView") &&
      !/^https:\/\/(?:[a-z]+\.)?(?:x\.com|twitter\.com|tradingview\.com)\//i.test(
        mark.text ?? "",
      )
    ) {
      notify("Укажите ссылку на публикацию");
      return;
    }
    if (
      b &&
      ["Тренд", "Луч", "Регрессионный тренд", "Проекция баров"].includes(
        tool,
      ) &&
      a.time === b.time
    ) {
      notify("Выберите другую свечу");
      return;
    }
    if ((tool === "Лонг" || tool === "Шорт") && !position(mark, s.risk)) {
      notify("Проверьте направление стопа и цену цели");
      return;
    }
    add(mark);
  }
  function pick(p: Drawing["a"], fixed?: Drawing["fixed"]) {
    if (tool === "Увеличение") {
      selectTool("Курсор");
      return;
    }
    if (!isDrawing(tool)) return;
    const next = [...points, p];
    if (isPath(tool) && points.length >= 2 && points.at(-1)?.time === p.time) {
      finish(tool, points);
      return;
    }
    if (next.length < pointCount(tool) && next.length < 2048) {
      setPoints(next);
      return;
    }
    finish(tool, next, tool === "Закреплённый текст" ? fixed : undefined);
  }
  async function loadImage(file?: File) {
    if (!file) return;
    try {
      const bitmap = await createImageBitmap(file);
      const canvas = document.createElement("canvas");
      const k = Math.min(1, 340 / bitmap.width, 240 / bitmap.height);
      canvas.width = Math.max(1, Math.round(bitmap.width * k));
      canvas.height = Math.max(1, Math.round(bitmap.height * k));
      canvas
        .getContext("2d")!
        .drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();
      const src = canvas.toDataURL("image/png");
      if (src.length > 400000) throw Error();
      setImage(src);
      notify("");
    } catch {
      notify("Изображение не удалось прочитать");
    }
  }
  function paneMarks(items: Drawing[] = empty, i: number) {
    if (hidden) return empty;
    return items.some((d) => !visible(d, i))
      ? items.filter((d) => visible(d, i))
      : items;
  }
  const visible = (d: Drawing, i: number) =>
    onChart(d, i, intervals[i], s.activeLayout);
  const deletable = (d: Drawing) =>
    !d.locked && d.kind !== "Сигнал" && visible(d, active);
  const favorites = savedSettings.favorites;
  const rows = useMemo(() => {
    const items = market?.list ?? [];
    const sorted = items
      .filter(
        (q) =>
          (!watch || favorites.includes(q.symbol)) &&
          (direction === "all" ||
            (direction === "up" ? q.change > 0 : q.change < 0)) &&
          q.turnover >= Math.max(0, Number(turnover)) * 1000000 &&
          q.symbol.includes(search.toUpperCase().trim()),
      )
      .sort((a, b) =>
        sort === "symbol"
          ? a.symbol.localeCompare(b.symbol)
          : b[sort] - a[sort],
      );
    return reverse ? sorted.reverse() : sorted;
  }, [market, search, favorites, sort, watch, reverse, turnover, direction]);
  const [limit, more] = useState(80);
  function deleteLayout(name: string) {
    setHistory({ key: "", past: [], future: [] });
    selectMark(undefined);
    const activeLayout = s.activeLayout === name ? undefined : s.activeLayout;
    patch({
      layouts: s.layouts.filter((l) => l.name !== name),
      activeLayout,
      marks: Object.fromEntries(
        Object.entries(s.marks).map(([market, items]) => [
          market,
          items.map((d) =>
            d.layoutName === name
              ? { ...d, layoutName: activeLayout ?? "" }
              : d,
          ),
        ]),
      ),
    });
  }
  function saveLayout() {
    const label = name.trim();
    if (!label) return;
    const {
      appearance,
      views,
      style,
      scale,
      inverted,
      count,
      arrangement,
      splits,
      sync,
      intervals,
      indicators,
    } = s;
    const others = s.layouts.filter((l) => l.name !== label);
    if (others.length >= 12) {
      notify("Можно сохранить до 12 шаблонов");
      return;
    }
    // Give drawings scoped to the unsaved workspace a home on first save.
    const scoped = Object.fromEntries(
      Object.entries(s.marks).map(([market, items]) => [
        market,
        items.map((d) =>
          d.layoutName === "" ? { ...d, layoutName: label } : d,
        ),
      ]),
    );
    if (!s.activeLayout) setHistory({ key: "", past: [], future: [] });
    patch({
      ...(!s.activeLayout ? { marks: scoped } : {}),
      activeLayout: label,
      layouts: [
        ...others,
        {
          name: label,
          appearance,
          views,
          style,
          scale,
          inverted,
          count,
          arrangement,
          splits,
          sync,
          intervals,
          indicators,
        },
      ],
    });
    rename("");
  }
  const paste = useEffectEvent((event: ClipboardEvent) => {
    if (
      config ||
      s.lockDrawings ||
      (event.target instanceof Element &&
        event.target.closest(
          "input,textarea,select,dialog,[contenteditable=true]",
        ))
    )
      return;
    const text = event.clipboardData?.getData("text/plain");
    const prefix = "TradeStats.Drawing:";
    let item = clipboard.current;
    if (text) {
      if (!text.startsWith(prefix) || text.length > 600000) return;
      try {
        const result = drawing.safeParse(JSON.parse(text.slice(prefix.length)));
        if (!result.success) return;
        item = result.data;
      } catch {
        return;
      }
    }
    if (item) {
      event.preventDefault();
      duplicate(item);
    }
  });
  const shortcuts = useEffectEvent((e: KeyboardEvent) => {
    if (config || (details && details === chosen)) return;
    if (e.key === "Escape") {
      choose("Курсор");
      clearPoints();
      menu(false);
      settings(false);
      selectMark(undefined);
      expand(false);
      return;
    }
    if (
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLSelectElement ||
      e.target instanceof HTMLTextAreaElement
    )
      return;
    if ((e.key === "Delete" || e.key === "Backspace") && chosen) {
      e.preventDefault();
      remove(chosen);
      return;
    }
    if (e.altKey && e.key === "Enter" && s.count > 1) {
      e.preventDefault();
      expand(!zoom);
      return;
    }
    if (e.ctrlKey || e.metaKey) {
      if (e.code === "KeyC" && chosen) {
        e.preventDefault();
        copyDrawing(chosen);
        return;
      }
      if (
        e.code === "KeyV" &&
        clipboard.current &&
        (!navigator.clipboard?.writeText ||
          (e.ctrlKey && /Mac|iPhone|iPad/.test(navigator.platform)))
      ) {
        e.preventDefault();
        duplicate(clipboard.current);
        return;
      }
      if (e.code !== "KeyZ" && e.code !== "KeyY") return;
      undo(e.shiftKey || e.code === "KeyY");
    } else if (e.altKey) {
      const keyTool = (Object.keys(drawingKeys) as Kind[]).find(
        (k) => "Key" + drawingKeys[k] === e.code,
      );
      if (keyTool) {
        e.preventDefault();
        selectTool(keyTool);
        return;
      }
      switch (e.code) {
        case "KeyI":
          patch(updateView(s, active, { inverted: !view.inverted }));
          break;
        case "KeyL":
          patch(
            updateView(s, active, {
              scale: view.scale === "Логарифм" ? "Обычная" : "Логарифм",
            }),
          );
          break;
        case "KeyP":
          patch(
            updateView(s, active, {
              scale: view.scale === "Проценты" ? "Обычная" : "Проценты",
            }),
          );
          break;
        case "KeyW":
          patch({ favorites: toggle(s.favorites, s.symbol) });
          break;
        case "KeyR":
          fit(reset + 1);
          break;
        default:
          return;
      }
    } else if (e.key === "/") menu(!showStudies);
    else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && rows.length) {
      const index = rows.findIndex((q) => q.symbol === s.symbol);
      const next =
        index < 0
          ? 0
          : (index + (e.key === "ArrowDown" ? 1 : -1) + rows.length) %
            rows.length;
      change({ symbol: rows[next].symbol });
      more(Math.max(limit, next + 1));
      requestAnimationFrame(() =>
        document
          .querySelector(".ts-list .active")
          ?.scrollIntoView?.({ block: "nearest" }),
      );
    } else if (/^[a-z]$/i.test(e.key)) {
      list(true);
      watchOnly(false);
      filter(e.key);
      requestAnimationFrame(() =>
        document.querySelector<HTMLInputElement>("#ts-search")?.focus(),
      );
    } else return;
    e.preventDefault();
  });
  useEffect(() => {
    const keydown = (e: KeyboardEvent) => shortcuts(e);
    const onPaste = (e: ClipboardEvent) => paste(e);
    window.addEventListener("keydown", keydown);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("keydown", keydown);
      window.removeEventListener("paste", onPaste);
    };
  }, []);
  return (
    <main className={"ts-terminal" + (s.light ? " ts-light" : "")}>
      <header>
        <a
          className="ts-logo"
          href={
            location.hostname === "platform.tradingstat.ru"
              ? "https://tradingstat.ru/"
              : "/"
          }
        >
          <ChartCandlestick />
          TradeStats
        </a>
        <div
          className="ts-options"
          role="group"
          aria-label="Таймфреймы"
          ref={frameMenu}
        >
          {frames.map((f) => (
            <button
              key={f}
              className="ts-frame"
              aria-pressed={intervals[active] === f}
              onClick={() => setFrame(f)}
            >
              {f}
            </button>
          ))}
        </div>
        <div className="ts-chart-actions">
          <StylePicker
            current={view.style}
            onPick={(style) => patch(updateView(s, active, { style }))}
          />
          <button aria-pressed={showStudies} onClick={() => menu(!showStudies)}>
            <Activity />
            Индикаторы · {s.indicators.length}
          </button>
          <LayoutPicker
            current={layout}
            sync={s.sync}
            onToggle={toggleSync}
            onPick={({ id, count }) => change({ count, arrangement: id })}
          />
          <button
            title="Скопировать ссылку на инструмент"
            onClick={() => void share()}
          >
            <Link2 />
          </button>
          <a
            title="Журнал сделок"
            href={
              location.hostname === "platform.tradingstat.ru"
                ? "https://tradingstat.ru/dashboard/trades"
                : "/dashboard/trades"
            }
          >
            <BookOpen size={16} />
          </a>
          <button title="Вся история" onClick={() => fit(reset + 1)}>
            <RotateCcw />
          </button>
        </div>
        <div className="ts-spacer" />
        <button
          title="Вид и шаблоны"
          aria-pressed={toolsOpen}
          onClick={() => settings(!toolsOpen)}
        >
          <Layers />
        </button>
        <button
          title="Настройки"
          aria-label="Настройки"
          aria-haspopup="dialog"
          onClick={() => configure(true)}
        >
          <Settings2 />
        </button>
        <button title="Тема" onClick={() => patch({ light: !s.light })}>
          {s.light ? <Moon /> : <Sun />}
        </button>
        <button
          title="Скринер"
          aria-pressed={showList}
          onClick={() => list(!showList)}
        >
          <PanelRight />
        </button>
      </header>
      {popups}
      {config && (
        <ChartSettings
          current={view}
          shared={s}
          index={active}
          count={s.count}
          onClose={() => configure(false)}
          onSave={(next, shared, all) => {
            patch({ ...updateView(s, active, next, all), ...shared });
            configure(false);
          }}
        />
      )}
      {toolsOpen && (
        <div className="ts-studies">
          <input
            aria-label="Имя шаблона"
            placeholder="Имя шаблона"
            maxLength={32}
            value={name}
            onChange={(e) => rename(e.target.value)}
          />
          <button disabled={!name.trim()} onClick={saveLayout}>
            {s.layouts.some((l) => l.name === name.trim())
              ? "Заменить"
              : "Сохранить"}
          </button>
          {s.layouts.map(({ name, ...layout }) => (
            <span key={name}>
              <button
                aria-pressed={name === s.activeLayout}
                onClick={() => change({ ...layout, activeLayout: name })}
              >
                {name}
              </button>
              <button
                title={"Удалить шаблон " + name}
                onClick={() => deleteLayout(name)}
              >
                <X size={12} />
              </button>
            </span>
          ))}
          <small>
            ↑ ↓ пары · / индикаторы · Alt + L логарифм · Alt + P проценты · Alt
            + I инверсия · Alt + R масштаб · Alt + A сигнал · Alt + W избранное
          </small>
        </div>
      )}
      {showStudies && (
        <div className="ts-studies">
          {studies.map((v) => (
            <button
              key={v}
              aria-pressed={s.indicators.includes(v)}
              onClick={() => patch({ indicators: toggle(s.indicators, v) })}
            >
              {v}
            </button>
          ))}
          <button title="Закрыть" onClick={() => menu(false)}>
            <X />
          </button>
        </div>
      )}
      {message && (
        <button className="ts-message" onClick={() => notify("")}>
          {message}
          <X />
        </button>
      )}
      {chosen && !hidden && !s.lockDrawings && (
        <DrawingEditor
          item={chosen}
          pane={active}
          frame={activeFrame}
          settings={s}
          offset={view.appearance.offset}
          patch={patch}
          change={(item) => edit(chosen, item)}
          details={details === chosen}
          configure={(open) => configureDrawing(open ? chosen : undefined)}
          copy={() => copyDrawing(chosen)}
          clone={() => duplicate(chosen)}
          remove={() => remove(chosen)}
          alert={(price) => quick("Сигнал", { price, time: chosen.a.time })}
          order={(action) => {
            const next = reorder(
              marks,
              chosen,
              action,
              paneMarks(marks, active),
            );
            if (next !== marks) {
              update(next);
              selectMark(chosen);
            }
          }}
        />
      )}
      {isDrawing(tool) && (
        <div className="ts-hint">
          {names[tool] ?? tool} ·{" "}
          {isText(tool) ? (
            <input
              aria-label="Подпись"
              placeholder={
                tool === "Таблица"
                  ? "Ячейки через ; строки через |"
                  : tool === "Публикация X" || tool === "Идея TradingView"
                    ? "https://…"
                    : "Введите текст"
              }
              maxLength={1024}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            />
          ) : tool === "Изображение" ? (
            <input
              aria-label="Файл изображения"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => void loadImage(e.target.files?.[0])}
            />
          ) : symbols.some((t) => t === tool) ? (
            <>
              {(tool === "Значок"
                ? ["★", "⚑", "◆", "✓", "✕", "●", "▲", "▼"]
                : tool === "Стикер"
                  ? ["🚀", "🎯", "🔥", "🐂", "🐻", "⚠️"]
                  : ["🙂", "😎", "😍", "🤔", "🙁", "😡", "👍"]
              ).map((v) => (
                <button
                  key={v}
                  onClick={() => setLabel(v)}
                  aria-pressed={label === v}
                >
                  {v}
                </button>
              ))}
              <input
                aria-label="Свой символ"
                maxLength={16}
                value={label}
                onChange={(e) => setLabel(e.target.value)}
              />
            </>
          ) : brushes.some((t) => t === tool) ? (
            "Проведите по графику"
          ) : isPath(tool) ? (
            <button
              disabled={points.length < 2}
              onClick={() => finish(tool, points)}
            >
              Завершить путь
            </button>
          ) : tool === "Лонг" || tool === "Шорт" ? (
            anchor ? (
              "Выберите стоп"
            ) : (
              "Выберите точку входа"
            )
          ) : tool === "Сигнал" ? (
            "Укажите цену. Сигнал действует при открытом инструменте"
          ) : (
            "Точка " + (points.length + 1) + " из " + pointCount(tool)
          )}{" "}
          · Esc
          <button
            title="Отменить рисование"
            onClick={() => selectTool("Курсор")}
          >
            <X />
          </button>
        </div>
      )}
      <div className="ts-body">
        <DrawingToolbar
          s={s}
          patch={patch}
          tool={tool}
          select={selectTool}
          hidden={hidden}
          hide={() => {
            hide(!hidden);
            selectMark(undefined);
          }}
          noIndicators={noIndicators}
          hideIndicators={() => hideStudies(!noIndicators)}
          clearIndicators={() => patch({ indicators: [] })}
          canClear={!s.lockDrawings && marks.some(deletable)}
          clear={() => {
            if (!s.lockDrawings) update(marks.filter((d) => !deletable(d)));
          }}
        >
          <button
            title="Отменить рисунок"
            disabled={!undoable || s.lockDrawings}
            onClick={() => undo()}
          >
            <Undo2 />
          </button>
          <button
            title="Повторить рисунок"
            disabled={!future.length || s.lockDrawings}
            onClick={() => undo(true)}
          >
            <Redo2 />
          </button>
        </DrawingToolbar>
        <ChartGrid
          layout={zoom ? layoutFor(1) : layout}
          sizes={s.splits[layout.id]}
          onResize={(sizes) =>
            patch({ splits: { ...s.splits, [layout.id]: sizes } })
          }
        >
          {[...groups.values()].map((group) => (
            <ChartGroup
              key={group.key}
              group={group}
              active={active}
              report={report}
              marks={s.marks[group.key] ?? empty}
              trigger={trigger}
              intervals={intervals}
            >
              {(data) =>
                group.indices.map((i) => {
                  const frame = intervals[i];
                  const paneView = chartView(s, i);
                  const series = data?.series[frame],
                    failed = data?.errors.includes(frame);
                  return (
                    <section
                      key={i + "-" + frame}
                      style={{ gridArea: zoom ? "a" : areaAt(i) }}
                      hidden={zoom && active !== i}
                      data-active={s.count > 1 && i === active}
                      onWheelCapture={() => activate(i)}
                      onPointerDownCapture={() => activate(i)}
                    >
                      <div className="ts-panel">
                        <button
                          className="ts-instrument"
                          aria-label={"Инструмент " + (i + 1)}
                          title={group.venue + " · " + group.symbol}
                          onClick={() => {
                            activate(i);
                            list(true);
                            watchOnly(false);
                            filter("");
                            trend("all");
                            minimum("");
                            requestAnimationFrame(() =>
                              document
                                .querySelector<HTMLInputElement>("#ts-search")
                                ?.focus(),
                            );
                          }}
                        >
                          {group.symbol}
                        </button>
                        <output
                          className="ts-interval"
                          aria-label={"Интервал " + (i + 1)}
                        >
                          {frame}
                        </output>
                        {paneView.appearance.venue && (
                          <span className="ts-venue">{group.venue}</span>
                        )}
                        {series?.length && data?.paging?.[frame] !== "end" ? (
                          <button
                            title={"Загрузить предыдущие свечи " + frame}
                            disabled={data?.paging?.[frame] === "busy"}
                            onClick={() => void data?.older(frame)}
                          >
                            {data?.paging?.[frame] === "error" ? (
                              "Повторить"
                            ) : data?.paging?.[frame] === "busy" ? (
                              "…"
                            ) : (
                              <History size={14} />
                            )}
                          </button>
                        ) : null}
                        {s.count > 1 && (
                          <button
                            title={
                              (zoom ? "Восстановить окна" : "Развернуть окно") +
                              " " +
                              (i + 1)
                            }
                            onClick={() => {
                              activate(i);
                              expand(!zoom);
                            }}
                          >
                            {zoom ? (
                              <Minimize2 size={14} />
                            ) : (
                              <Maximize2 size={14} />
                            )}
                          </button>
                        )}
                        {failed && <span className="loss">Нет обновлений</span>}
                      </div>
                      {series?.length ? (
                        <PriceChart
                          {...paneView}
                          cursor={cursor}
                          title={group.symbol + "-" + frame}
                          instrument={group.key}
                          sync={s.sync}
                          active={i === active}
                          cloneOffset={i === active ? cloneOffset : undefined}
                          bars={series}
                          light={s.light}
                          indicators={noIndicators ? noStudies : s.indicators}
                          marks={paneMarks(s.marks[group.key], i)}
                          draft={
                            group.key === key &&
                            anchor &&
                            isDrawing(tool) &&
                            shapes.has(tool)
                              ? {
                                  kind: tool,
                                  a: anchor,
                                  b: points[1],
                                  extra: points.slice(2),
                                }
                              : undefined
                          }
                          selected={
                            group.key === key && i === active
                              ? chosen
                              : undefined
                          }
                          configureDrawing={(item) => {
                            selectMark(item);
                            configureDrawing(item);
                          }}
                          magnet={s.magnet}
                          weakMagnet={s.weakMagnet}
                          snapStudies={s.snapStudies}
                          tool={tool}
                          quick={quick}
                          onStroke={(pts) => {
                            if (isDrawing(tool)) finish(tool, pts);
                          }}
                          editing={
                            !isDrawing(tool) &&
                            tool !== "Увеличение" &&
                            !s.lockDrawings
                          }
                          edit={
                            tool === "Ластик"
                              ? (item) => {
                                  if (item) remove(item);
                                }
                              : edit
                          }
                          risk={s.risk}
                          pick={pick}
                          reset={reset}
                        />
                      ) : (
                        <div className="ts-placeholder">
                          {failed
                            ? "Данные биржи недоступны. Повтор через 15 с…"
                            : "Загрузка свечей…"}
                        </div>
                      )}
                    </section>
                  );
                })
              }
            </ChartGroup>
          ))}
        </ChartGrid>
        {showList && (
          <aside>
            <div>
              <button aria-pressed={!watch} onClick={() => watchOnly(false)}>
                Скринер
              </button>
              <button aria-pressed={watch} onClick={() => watchOnly(true)}>
                <Star />
                Избранное
              </button>
              <button title="Скрыть" onClick={() => list(false)}>
                <X />
              </button>
            </div>
            <select
              aria-label="Биржа"
              value={s.venue}
              onChange={(e) =>
                change({ venue: e.target.value as Venue, symbol: "BTCUSDT" })
              }
            >
              {venues.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
            <input
              id="ts-search"
              aria-label="Поиск"
              type="search"
              value={search}
              placeholder="Поиск по USDT-парам"
              onChange={(e) => filter(e.target.value)}
            />
            <div className="ts-filters">
              <select
                aria-label="Динамика"
                value={direction}
                onChange={(e) => trend(e.target.value)}
              >
                <option value="all">Все пары</option>
                <option value="up">Растут</option>
                <option value="down">Падают</option>
              </select>
              <input
                aria-label="Минимальный оборот, млн USDT"
                type="number"
                min="0"
                step="any"
                placeholder="От млн USDT"
                value={turnover}
                onChange={(e) => minimum(e.target.value)}
              />
            </div>
            <div className="ts-sort">
              <button onClick={() => sortBy("symbol")}>
                Пара{sort === "symbol" ? (reverse ? " ↓" : " ↑") : ""}
              </button>
              <button onClick={() => sortBy("turnover")}>
                Оборот{sort === "turnover" ? (reverse ? " ↑" : " ↓") : ""}
              </button>
              <button onClick={() => sortBy("change")}>
                24 ч{sort === "change" ? (reverse ? " ↑" : " ↓") : ""}
              </button>
            </div>
            {market?.failed && (
              <small>Список не обновился. Повтор через 30 с.</small>
            )}
            <div className="ts-list">
              {!rows.length && (
                <p>{market ? "Нет инструментов" : "Загрузка…"}</p>
              )}
              {rows.slice(0, limit).map((q) => (
                <div
                  key={q.symbol}
                  className={s.symbol === q.symbol ? "active" : ""}
                >
                  <button
                    title={"Избранное " + q.symbol}
                    aria-pressed={s.favorites.includes(q.symbol)}
                    onClick={() =>
                      patch({ favorites: toggle(s.favorites, q.symbol) })
                    }
                  >
                    <Star
                      size={15}
                      fill={
                        s.favorites.includes(q.symbol) ? "currentColor" : "none"
                      }
                    />
                  </button>
                  <button
                    onClick={() => {
                      change({ symbol: q.symbol });
                      if (window.innerWidth <= 760) list(false);
                    }}
                  >
                    <b>{q.symbol.slice(0, -4)}</b>
                    <span>
                      {fmt(
                        q.symbol === s.symbol && current ? current : q.price,
                      )}
                      <small>{compact.format(q.turnover)}</small>
                    </span>
                    <span className={q.change >= 0 ? "gain" : "loss"}>
                      {q.change.toFixed(2)}%
                    </span>
                  </button>
                </div>
              ))}
              {rows.length > limit && (
                <button onClick={() => more(limit + 80)}>Показать ещё</button>
              )}
            </div>
          </aside>
        )}
      </div>
      <footer>
        {busy && <small>Сохранение…</small>}
        <small className={data?.streaming ? "gain" : ""}>
          {!data
            ? "Загрузка"
            : data.failed
              ? "Ошибка данных"
              : data.streaming
                ? "● Live"
                : "REST · 15 с"}
        </small>
        {marks
          .filter((d) => belongsTo(d, active, s.activeLayout))
          .map((d, i) => {
            const pos = position(d, s.risk);
            return (
              <span className="ts-object" key={i}>
                {!visible(d, active) && (
                  <button
                    title="Показать рисунок на этом интервале"
                    disabled={s.lockDrawings}
                    onClick={() => {
                      hide(false);
                      edit(d, {
                        ...d,
                        hidden: false,
                        visibleFrames:
                          d.visibleFrames &&
                          !d.visibleFrames.includes(activeFrame)
                            ? [...d.visibleFrames, activeFrame]
                            : d.visibleFrames,
                      });
                    }}
                  >
                    <Eye size={14} />
                  </button>
                )}
                <button
                  disabled={!visible(d, active)}
                  title="Изменить рисунок"
                  aria-pressed={chosen === d}
                  onClick={() => {
                    choose("Курсор");
                    clearPoints();
                    hide(false);
                    selectMark(d);
                  }}
                >
                  {d.kind} {fmt(d.a.price)}{" "}
                  {d.kind === "Диапазон" &&
                    d.b &&
                    `→ ${fmt(d.b.price)} · ${((d.b.price / d.a.price - 1) * 100).toFixed(2)}% · ${Math.abs(d.b.time - d.a.time) / 60} мин`}
                  {pos && `· ${fmt(pos.size)} шт. · ${d.rr}R`}
                  {d.locked && <Lock size={12} />}
                </button>
                <button
                  title="Удалить"
                  disabled={d.locked || s.lockDrawings}
                  onClick={() => remove(d)}
                >
                  <X size={12} />
                </button>
              </span>
            );
          })}
        <div className="ts-spacer" />
        <a href="https://www.tradingview.com/" target="_blank" rel="noreferrer">
          TradingView Lightweight Charts™ © 2025 TradingView, Inc.
        </a>
      </footer>
    </main>
  );
}
