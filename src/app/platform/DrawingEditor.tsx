"use client";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  AlarmClockPlus,
  Check,
  ChevronRight,
  Copy,
  Ellipsis,
  EyeOff,
  GripVertical,
  Hexagon,
  Layers,
  LayoutGrid,
  Lock,
  Pencil,
  Plus,
  Trash2,
  Type,
  Unlock,
  X,
} from "lucide-react";
import {
  frames,
  drawing,
  position,
  type Drawing,
  type Frame,
  type Settings,
} from "./market";
import { names, isText } from "./drawingTools";
import {
  defaultWidth,
  frameActions,
  frameRange,
  isLevel,
  layerActions,
  lineColor,
  priceTagged,
  styleOf,
  type LayerAction,
} from "./drawingOptions";

type Props = {
  item: Drawing;
  frame: Frame;
  settings: Settings;
  pane: number;
  offset: number;
  patch: (delta: Partial<Settings>) => void;
  change: (item: Drawing) => void;
  order: (action: LayerAction) => void;
  clone: () => void;
  copy: () => void;
  remove: () => void;
  alert: (price: number) => void;
  details: boolean;
  configure: (open: boolean) => void;
};
type Point = { x: number; y: number };
function widths(d: Drawing) {
  const values =
    d.kind === "Маркер"
      ? [5, 10, 15, 20]
      : d.kind === "Стрелка-маркер"
        ? [1, 2, 3, 4, 5]
        : [1, 2, 3, 4];
  return d.width && !values.includes(d.width) ? [...values, d.width] : values;
}
const lines = {
  solid: "Сплошная",
  dashed: "Штриховая",
  dotted: "Пунктирная",
} as const;
const colors = [
  "#ffffff",
  "#b2b5be",
  "#787b86",
  "#434651",
  "#131722",
  "#000000",
  "#f23645",
  "#ff9800",
  "#fdd835",
  "#4caf50",
  "#089981",
  "#00bcd4",
  "#2962ff",
  "#3f51b5",
  "#9c27b0",
  "#e91e63",
  "#795548",
  "#607d8b",
];
const clamp = (v: number, limit: number) => Math.max(5, Math.min(v, limit - 5));
function locate(box: DOMRect, x: number, y: number) {
  return {
    x: clamp(x, window.innerWidth - box.width),
    y: clamp(y, window.innerHeight - box.height),
  };
}
function Sample({
  width = 1,
  dash = "solid",
}: {
  width?: number;
  dash?: Drawing["dash"];
}) {
  return (
    <span
      className="ts-line-sample"
      style={{ borderTopStyle: dash, borderTopWidth: width }}
    />
  );
}
function More({
  item: d,
  settings: s,
  frame,
  pane,
  commit,
  order,
  copy,
  clone,
  close,
}: Props & { commit: (patch: Partial<Drawing>) => void; close: () => void }) {
  const [sub, show] = useState<{ name: string; left: number; top: number }>();
  function submenu(name: string, trigger: HTMLElement) {
    const b = trigger.getBoundingClientRect(),
      width = 234;
    show({
      name,
      left: clamp(
        b.right + width + 4 < innerWidth ? b.right : b.left - width,
        innerWidth - width,
      ),
      top: clamp(b.top, innerHeight - 160),
    });
  }
  const scopes = [
    "Не синхронизировать",
    "Синхронизировать на всех графиках",
    "Синхр. везде",
  ];
  const sync = d.pane !== undefined ? 0 : d.layoutName !== undefined ? 1 : 2;
  const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl";
  return (
    <>
      {["Порядок слоев", "Видимость на интервалах"].map((name, i) => (
        <button
          key={name}
          aria-expanded={sub?.name === name}
          onMouseEnter={(e) => submenu(name, e.currentTarget)}
          onClick={(e) => submenu(name, e.currentTarget)}
        >
          {i === 0 ? <Layers /> : <span />}
          {name}
          <ChevronRight />
        </button>
      ))}
      <div onMouseEnter={() => show(undefined)}>
        <hr />
        <button
          onClick={() => {
            close();
            clone();
          }}
        >
          <Copy />
          Клонировать<kbd>{mod} + Drag</kbd>
        </button>
        <button
          onClick={() => {
            close();
            copy();
          }}
        >
          <span />
          Копировать<kbd>{mod} + C</kbd>
        </button>
        <hr />
        {scopes.map((label, i) => (
          <button
            key={label}
            aria-checked={sync === i}
            role="menuitemradio"
            onClick={() =>
              commit({
                pane: i === 0 ? pane : undefined,
                layoutName: i === 2 ? undefined : (s.activeLayout ?? ""),
              })
            }
          >
            {sync === i ? <Check /> : <span />}
            {label}
          </button>
        ))}
        <hr />
        <button onClick={() => commit({ hidden: true })}>
          <EyeOff />
          Скрыть
        </button>
      </div>
      {sub && (
        <div
          className="ts-edit-menu ts-edit-sub"
          role="menu"
          aria-label={sub.name}
          style={{ left: sub.left, top: sub.top }}
        >
          {sub.name === "Порядок слоев" ? (
            layerActions.map((action) => (
              <button
                key={action}
                onClick={() => {
                  close();
                  order(action);
                }}
              >
                {action}
              </button>
            ))
          ) : (
            <>
              {frameActions.map((action) => (
                <button
                  key={action}
                  onClick={() =>
                    commit({ visibleFrames: frameRange(action, frame) })
                  }
                >
                  {action}
                </button>
              ))}
              <button
                onClick={() =>
                  commit({
                    visibleFrames: (d.visibleFrames ?? frames).filter(
                      (f) => f !== frame,
                    ),
                  })
                }
              >
                Скрыть на текущем интервале
              </button>
            </>
          )}
        </div>
      )}
    </>
  );
}
function Templates({
  item,
  settings,
  patch,
  commit,
  close,
}: Props & { commit: (p: Partial<Drawing>) => void; close: () => void }) {
  const [name, set] = useState("");
  const all = settings.drawingTemplates;
  const same = all.filter((t) => t.kind === item.kind);
  const others = all.filter(
    (t) => t.kind !== item.kind || t.name !== name.trim(),
  );
  return (
    <>
      <button disabled={item.locked} onClick={() => commit(styleOf())}>
        Восстановить по умолчанию
      </button>
      {same.map((t) => (
        <div className="ts-edit-row" key={t.name}>
          <button
            disabled={item.locked}
            onClick={() => commit({ ...styleOf(), ...t.style })}
          >
            {t.name}
          </button>
          <button
            title={"Удалить шаблон " + t.name}
            onClick={() =>
              patch({ drawingTemplates: all.filter((v) => v !== t) })
            }
          >
            <X />
          </button>
        </div>
      ))}
      <hr />
      <form
        className="ts-edit-row"
        onSubmit={(e) => {
          e.preventDefault();
          patch({
            drawingTemplates: [
              ...others,
              { kind: item.kind, name: name.trim(), style: styleOf(item) },
            ],
          });
          close();
        }}
      >
        <input
          aria-label="Имя шаблона рисунка"
          value={name}
          onChange={(e) => set(e.target.value)}
          placeholder="Имя шаблона"
          maxLength={40}
        />
        <button
          title={
            others.length < all.length ? "Заменить шаблон" : "Сохранить шаблон"
          }
          disabled={!name.trim() || others.length >= 100}
        >
          <Plus />
        </button>
      </form>
    </>
  );
}
export default function DrawingEditor(props: Props) {
  const { item: d, settings: s, change, patch, details, configure } = props;
  const root = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null),
    pop = useRef<HTMLDivElement>(null);
  const [pos, place] = useState<Point>();
  const drag = useRef<Point | null>(null);
  const [menu, open] = useState<{ name: string; rect: DOMRect }>();
  const close = () => open(undefined);
  const commit = (delta: Partial<Drawing>) => {
    change({ ...d, ...delta });
    close();
  };
  const title = names[d.kind] ?? d.kind;
  useLayoutEffect(() => {
    function fit() {
      const box = bar.current!.getBoundingClientRect();
      const bounds = bar
        .current!.closest(".ts-terminal")!
        .querySelector(".ts-plots")
        ?.getBoundingClientRect();
      const x =
        s.editorPosition?.x ??
        (bounds ? bounds.left + bounds.width * 0.63 : innerWidth / 2) -
          box.width / 2;
      place(locate(box, x, s.editorPosition?.y ?? (bounds?.top ?? 54) + 5));
      open(undefined);
    }
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [s.editorPosition, d.kind]);
  useLayoutEffect(() => {
    if (!menu || !pop.current) return;
    const { rect } = menu,
      box = pop.current.getBoundingClientRect();
    const top =
      rect.bottom + 4 + box.height > innerHeight && rect.top > box.height + 4
        ? rect.top - 4 - box.height
        : rect.bottom + 4;
    const point = locate(box, rect.left, top);
    pop.current.style.left = point.x + "px";
    pop.current.style.top = point.y + "px";
  }, [menu]);
  useEffect(() => {
    if (!menu) return;
    function outside(e: Event) {
      if (!root.current?.contains(e.target as Node)) open(undefined);
    }
    function key(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.stopPropagation();
        open(undefined);
      }
    }
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", key, true);
    };
  }, [menu]);
  function trigger(name: string, children: ReactNode, disabled = false) {
    return (
      <button
        aria-label={name}
        title={name}
        disabled={disabled}
        aria-expanded={menu?.name === name}
        onClick={(e) =>
          open(
            menu?.name === name
              ? undefined
              : { name, rect: e.currentTarget.getBoundingClientRect() },
          )
        }
      >
        {children}
      </button>
    );
  }
  const stroke = lineColor(d),
    text = d.textColor ?? stroke;
  const width = d.width ?? defaultWidth(d);
  const lock = d.locked ? "Разблокировать" : "Закрепить";
  const colorKey = menu?.name === "Цвет текста" ? "textColor" : "color";
  const opacityKey = colorKey === "color" ? "opacity" : "textOpacity";
  const color = colorKey === "color" ? stroke : text;
  const image = d.kind === "Изображение";
  return (
    <div ref={root} className="ts-drawing-editor">
      <div
        role="toolbar"
        aria-label={"Редактирование · " + title}
        className="ts-edit-bar"
        ref={bar}
        style={{ left: pos?.x, top: pos?.y }}
      >
        <button
          className="ts-edit-grip"
          title="Переместить панель рисунка"
          onDoubleClick={() => patch({ editorPosition: undefined })}
          onPointerDown={(e) => {
            close();
            drag.current = {
              x: e.clientX - (pos?.x ?? 0),
              y: e.clientY - (pos?.y ?? 0),
            };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            const a = drag.current;
            if (a)
              place(
                locate(
                  bar.current!.getBoundingClientRect(),
                  e.clientX - a.x,
                  e.clientY - a.y,
                ),
              );
          }}
          onPointerUp={() => {
            if (drag.current) patch({ editorPosition: pos });
            drag.current = null;
          }}
          onPointerCancel={() => {
            drag.current = null;
          }}
        >
          <GripVertical />
        </button>
        {!image &&
          trigger(
            "Шаблоны рисунка",
            <>
              <LayoutGrid />
              <Plus className="ts-editor-add" />
            </>,
          )}
        {!image &&
          trigger(
            "Цвет рисунка",
            <>
              <Pencil />
              <i style={{ background: stroke }} />
            </>,
            d.locked,
          )}
        {trigger(
          "Цвет текста",
          <>
            <Type />
            <i style={{ background: text }} />
          </>,
          d.locked,
        )}
        {!image && (!isText(d.kind) || d.b || d.kind === "Таблица") && (
          <>
            {trigger(
              "Толщина линии",
              <>
                <Sample width={width} />
                {width}px
              </>,
              d.locked,
            )}
            {trigger("Стиль линии", <Sample dash={d.dash} />, d.locked)}
          </>
        )}
        <button
          title="Настройки рисунка"
          onClick={() => {
            close();
            configure(true);
          }}
        >
          <Hexagon />
          <span className="ts-hex-dot" />
        </button>
        {d.kind !== "Сигнал" &&
          !d.fixed &&
          trigger("Добавить оповещение", <AlarmClockPlus />)}
        <button
          title={lock}
          aria-label={lock}
          aria-pressed={!!d.locked}
          onClick={() => commit({ locked: !d.locked })}
        >
          {d.locked ? <Lock /> : <Unlock />}
        </button>
        <button
          title="Удалить рисунок"
          disabled={d.locked}
          onClick={props.remove}
        >
          <Trash2 />
        </button>
        {trigger("Ещё", <Ellipsis />)}
      </div>
      {menu && (
        <div
          className="ts-edit-menu"
          ref={pop}
          role="menu"
          aria-label={menu.name}
          data-menu={menu.name}
        >
          {menu.name === "Ещё" && (
            <More {...props} commit={commit} close={close} />
          )}
          {menu.name === "Шаблоны рисунка" && (
            <Templates {...props} commit={commit} close={close} />
          )}
          {menu.name === "Толщина линии" &&
            widths(d).map((w) => (
              <button
                key={w}
                aria-pressed={w === width}
                onClick={() => commit({ width: w })}
              >
                <Sample width={w} />
                {w}px
              </button>
            ))}
          {menu.name === "Стиль линии" &&
            (Object.keys(lines) as (keyof typeof lines)[]).map((dash) => (
              <button
                key={dash}
                aria-pressed={dash === (d.dash ?? "solid")}
                onClick={() => commit({ dash })}
              >
                <Sample dash={dash} />
                {lines[dash]}
              </button>
            ))}
          {menu.name === "Добавить оповещение" && (
            <form
              className="ts-edit-form"
              onSubmit={(e) => {
                e.preventDefault();
                const p = Number(new FormData(e.currentTarget).get("price"));
                if (p > 0) {
                  close();
                  props.alert(p);
                }
              }}
            >
              <strong>Оповещение · {s.symbol}</strong>
              <label>
                Пересечение цены
                <input
                  type="number"
                  step="any"
                  min="0"
                  name="price"
                  required
                  defaultValue={d.a.price}
                />
              </label>
              <small>Действует при открытом инструменте</small>
              <button type="submit">Создать оповещение</button>
            </form>
          )}
          {(menu.name === "Цвет рисунка" || menu.name === "Цвет текста") && (
            <div className="ts-edit-form">
              <div className="ts-edit-colors">
                {colors.map((c) => (
                  <button
                    key={c}
                    title={c}
                    style={{ backgroundColor: c }}
                    aria-pressed={c === color}
                    onClick={() => commit({ [colorKey]: c })}
                  />
                ))}
              </div>
              <label>
                Свой цвет
                <input
                  type="color"
                  aria-label={menu.name}
                  value={color}
                  onChange={(e) => change({ ...d, [colorKey]: e.target.value })}
                />
              </label>
              <label>
                Непрозрачность
                <input
                  type="range"
                  min="0"
                  max="100"
                  value={d[opacityKey] ?? 100}
                  onChange={(e) =>
                    change({ ...d, [opacityKey]: +e.target.value })
                  }
                />
                {d[opacityKey] ?? 100}%
              </label>
            </div>
          )}
        </div>
      )}
      {details && <Properties {...props} />}
    </div>
  );
}

const tabs = ["Стиль", "Текст", "Координаты", "Видимость"] as const;
function Properties({ item, change, configure, offset }: Props) {
  const node = useRef<HTMLDialogElement>(null);
  const [tab, select] = useState<(typeof tabs)[number]>(
    isText(item.kind) ? "Текст" : "Стиль",
  );
  const [d, set] = useState(item);
  const update = (patch: Partial<Drawing>) => set({ ...d, ...patch });
  const points = [d.a, ...(d.b ? [d.b] : []), ...(d.extra ?? [])];
  const [index, show] = useState(0);
  const point = points[index];
  function coordinate(delta: Partial<Drawing["a"]>) {
    const next = { ...point, ...delta };
    if (index === 0) update({ a: next });
    else if (index === 1 && d.b) update({ b: next });
    else
      update({
        extra: d.extra?.map((p, i) => (i + (d.b ? 2 : 1) === index ? next : p)),
      });
  }
  const allowed = d.visibleFrames ?? frames;
  const valid =
    drawing.safeParse(d).success &&
    (!(d.kind === "Публикация X" || d.kind === "Идея TradingView") ||
      /^https:\/\/(?:[a-z]+\.)?(?:x\.com|twitter\.com|tradingview\.com)\//i.test(
        d.text ?? "",
      )) &&
    (!isText(d.kind) || d.text?.trim()) &&
    (!(d.kind === "Шорт" || d.kind === "Лонг") || position(d, 1)) &&
    (!["Луч", "Тренд", "Регрессионный тренд", "Проекция баров"].includes(
      d.kind,
    ) ||
      d.a.time !== d.b?.time);
  useLayoutEffect(() => {
    const el = node.current!;
    if (el.showModal) el.showModal();
    else el.setAttribute("open", "");
    return () => el.close?.();
  }, []);
  const color = lineColor(d);
  const localDate = new Date((point.time + offset * 3600) * 1000);
  const image = d.kind === "Изображение";
  return (
    <dialog
      ref={node}
      className="ts-properties"
      aria-label="Настройки рисунка"
      onCancel={() => configure(false)}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) {
            change(d);
            configure(false);
          }
        }}
      >
        <div className="ts-edit-row">
          <strong>{names[d.kind] ?? d.kind}</strong>
          <button
            type="button"
            title="Закрыть настройки рисунка"
            onClick={() => configure(false)}
          >
            <X />
          </button>
        </div>
        <div role="tablist">
          {tabs.map((name) => (
            <button
              type="button"
              role="tab"
              aria-selected={tab === name}
              key={name}
              onClick={() => select(name)}
            >
              {name}
            </button>
          ))}
        </div>
        <fieldset disabled={item.locked}>
          {tab === "Стиль" && (
            <>
              {!image && (
                <>
                  <label>
                    Цвет рисунка
                    <input
                      type="color"
                      value={color}
                      onChange={(e) => update({ color: e.target.value })}
                    />
                  </label>
                  <label>
                    Непрозрачность
                    <input
                      type="range"
                      min="0"
                      max="100"
                      value={d.opacity ?? 100}
                      onChange={(e) => update({ opacity: +e.target.value })}
                    />
                    {d.opacity ?? 100}%
                  </label>
                </>
              )}
              {!image && (!isText(d.kind) || d.b || d.kind === "Таблица") && (
                <>
                  <label>
                    Толщина линии
                    <select
                      value={d.width ?? defaultWidth(d)}
                      onChange={(e) =>
                        update({ width: +e.target.value as Drawing["width"] })
                      }
                    >
                      {widths(d).map((w) => (
                        <option key={w} value={w}>
                          {w}px
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Стиль линии
                    <select
                      value={d.dash ?? "solid"}
                      onChange={(e) =>
                        update({ dash: e.target.value as Drawing["dash"] })
                      }
                    >
                      {Object.entries(lines).map(([v, label]) => (
                        <option key={v} value={v}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                </>
              )}
              {priceTagged(d) && (
                <label>
                  <input
                    type="checkbox"
                    checked={d.priceLabel !== false}
                    onChange={(e) => update({ priceLabel: e.target.checked })}
                  />
                  Метка цены
                </label>
              )}
              {d.kind === "Прямоугольник" && (
                <>
                  <label>
                    Заливка
                    <input
                      type="color"
                      value={d.fillColor ?? color}
                      onChange={(e) => update({ fillColor: e.target.value })}
                    />
                  </label>
                  <label>
                    Непрозрачность заливки
                    <input
                      type="range"
                      min="0"
                      max="100"
                      value={d.fillOpacity ?? 15}
                      onChange={(e) => update({ fillOpacity: +e.target.value })}
                    />
                    {d.fillOpacity ?? 15}%
                  </label>
                </>
              )}
              {image && (
                <label>
                  Непрозрачность изображения
                  <input
                    type="range"
                    min="0"
                    max="100"
                    value={d.opacity ?? 100}
                    onChange={(e) => update({ opacity: +e.target.value })}
                  />
                </label>
              )}
              {(d.kind === "Лонг" || d.kind === "Шорт") && (
                <label>
                  Прибыль / риск
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={d.rr ?? 3}
                    onChange={(e) => update({ rr: +e.target.value })}
                  />
                </label>
              )}
            </>
          )}
          {tab === "Текст" && (
            <>
              <textarea
                aria-label="Изменить подпись"
                placeholder="Текст"
                maxLength={1024}
                value={d.text ?? ""}
                onChange={(e) => update({ text: e.target.value })}
              />
              <div className="ts-edit-row">
                <input
                  aria-label="Цвет текста"
                  type="color"
                  value={d.textColor ?? color}
                  onChange={(e) => update({ textColor: e.target.value })}
                />
                <select
                  aria-label="Размер текста"
                  value={d.fontSize ?? (isText(d.kind) ? 14 : 13)}
                  onChange={(e) => update({ fontSize: +e.target.value })}
                >
                  {[8, 10, 11, 12, 13, 14, 16, 18, 20, 24, 28, 32, 40, 48].map(
                    (n) => (
                      <option key={n}>{n}</option>
                    ),
                  )}
                </select>
                <button
                  type="button"
                  title="Жирный"
                  aria-pressed={d.bold ?? isText(d.kind)}
                  onClick={() => update({ bold: !(d.bold ?? isText(d.kind)) })}
                >
                  <b>B</b>
                </button>
                <button
                  type="button"
                  title="Курсив"
                  aria-pressed={!!d.italic}
                  onClick={() => update({ italic: !d.italic })}
                >
                  <em>I</em>
                </button>
              </div>
              <label>
                Непрозрачность текста
                <input
                  type="range"
                  min="0"
                  max="100"
                  value={d.textOpacity ?? 100}
                  onChange={(e) => update({ textOpacity: +e.target.value })}
                />
                {d.textOpacity ?? 100}%
              </label>
              {!isText(d.kind) && (
                <div className="ts-edit-row">
                  <select
                    aria-label="По вертикали"
                    value={d.valign ?? "top"}
                    onChange={(e) =>
                      update({ valign: e.target.value as Drawing["valign"] })
                    }
                  >
                    <option value="top">Сверху</option>
                    <option value="middle">Посередине</option>
                    <option value="bottom">Снизу</option>
                  </select>
                  <select
                    aria-label="По горизонтали"
                    value={d.align ?? "center"}
                    onChange={(e) =>
                      update({ align: e.target.value as Drawing["align"] })
                    }
                  >
                    <option value="left">Слева</option>
                    <option value="center">По центру</option>
                    <option value="right">Справа</option>
                  </select>
                </div>
              )}
            </>
          )}
          {tab === "Координаты" &&
            (d.fixed ? (
              (["x", "y"] as const).map((key) => (
                <label key={key}>
                  {key.toUpperCase()}, %
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="any"
                    value={d.fixed![key] * 100}
                    onChange={(e) =>
                      update({
                        fixed: {
                          ...d.fixed!,
                          [key]: Number(e.target.value) / 100,
                        },
                      })
                    }
                  />
                </label>
              ))
            ) : (
              <>
                {points.length > 1 && (
                  <label>
                    Точка
                    <select
                      value={index}
                      onChange={(e) => show(+e.target.value)}
                    >
                      {points.map((_, i) => (
                        <option key={i} value={i}>
                          {i + 1}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {d.kind !== "Вертикаль" && (
                  <label>
                    Цена
                    <input
                      key={"price" + index}
                      type="number"
                      step="any"
                      min="0"
                      required
                      defaultValue={point.price}
                      onChange={(e) => coordinate({ price: +e.target.value })}
                    />
                  </label>
                )}
                {!isLevel(d) && (
                  <label>
                    Время UTC{offset >= 0 ? "+" : ""}
                    {offset}
                    <input
                      key={"time" + index}
                      type="datetime-local"
                      step="1"
                      defaultValue={
                        Number.isFinite(localDate.getTime())
                          ? localDate.toISOString().slice(0, 19)
                          : ""
                      }
                      onChange={(e) =>
                        coordinate({
                          time: e.target.valueAsNumber / 1000 - offset * 3600,
                        })
                      }
                    />
                  </label>
                )}
              </>
            ))}
          {tab === "Видимость" && (
            <>
              <label>
                <input
                  type="checkbox"
                  checked={allowed.length === frames.length}
                  onChange={(e) =>
                    update({ visibleFrames: e.target.checked ? undefined : [] })
                  }
                />
                Все интервалы
              </label>
              <div className="ts-edit-frames">
                {frames.map((f) => (
                  <label key={f}>
                    <input
                      type="checkbox"
                      checked={allowed.includes(f)}
                      onChange={(e) =>
                        update({
                          visibleFrames: e.target.checked
                            ? [...allowed, f]
                            : allowed.filter((x) => x !== f),
                        })
                      }
                    />
                    {f}
                  </label>
                ))}
              </div>
            </>
          )}
        </fieldset>
        {!valid && (
          <small role="alert">Проверьте текст и координаты рисунка</small>
        )}
        {item.locked && <small>Разблокируйте рисунок для редактирования</small>}
        <div className="ts-edit-row ts-edit-actions">
          {(d.kind === "Публикация X" || d.kind === "Идея TradingView") &&
            d.text?.startsWith("https://") && (
              <a href={d.text} target="_blank" rel="noopener noreferrer">
                Открыть публикацию
              </a>
            )}
          <button type="button" onClick={() => configure(false)}>
            Отмена
          </button>
          <button type="submit" disabled={!valid || item.locked}>
            Ок
          </button>
        </div>
      </form>
    </dialog>
  );
}
