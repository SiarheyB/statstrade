import { useRef, useState, type ReactNode } from "react";
import {
  AlarmClock,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  Brush,
  ChartNoAxesCombined,
  Check,
  ChevronRight,
  Circle,
  Diamond,
  Dot,
  Eraser,
  Eye,
  EyeOff,
  GripVertical,
  Highlighter,
  ImageIcon,
  Link2,
  Link2Off,
  Lock,
  Magnet,
  MessageSquare,
  MousePointer2,
  PenLine,
  RectangleHorizontal,
  Ruler,
  Smile,
  Star,
  Table,
  Trash2,
  Type,
  Unlock,
  WandSparkles,
  ZoomIn,
} from "lucide-react";
import {
  arrows,
  brushes,
  channels,
  cursors,
  cycles,
  fibonacci,
  figures,
  forks,
  forecasts,
  gann,
  lines,
  measures,
  media,
  names,
  notes,
  patterns,
  shortcuts,
  symbols,
  volumes,
  waves,
  isDrawing,
  type Tool,
} from "./drawingTools";
import type { Settings } from "./market";
import { usePicker } from "./usePicker";

type Group = readonly [string, readonly Tool[]];
const sections: Group[][] = [
  [["Курсоры", cursors]],
  [
    ["Линии тренда", lines],
    ["Каналы", channels],
    ["Вилы", forks],
  ],
  [
    ["Фибоначчи", fibonacci],
    ["Ганн", gann],
  ],
  [
    ["Паттерны", patterns],
    ["Волны Эллиотта", waves],
    ["Циклы", cycles],
  ],
  [
    ["Прогнозирование", forecasts],
    ["Объём", volumes],
    ["Измерения", measures],
  ],
  [
    ["Кисти", brushes],
    ["Стрелки", arrows],
    ["Фигуры", figures],
  ],
  [
    ["Текст и заметки", notes],
    ["Содержимое", media],
  ],
  [["Значки и эмодзи", symbols]],
];
const icons: Partial<Record<Tool, typeof Star>> = {
  Точка: Dot,
  Указатель: MousePointer2,
  Демонстрация: Circle,
  Магия: WandSparkles,
  Ластик: Eraser,
  Кисть: Brush,
  Маркер: Highlighter,
  Стрелка: ArrowUpRight,
  "Стрелка вверх": ArrowUp,
  "Стрелка вниз": ArrowDown,
  "Стрелка влево": ArrowLeft,
  "Стрелка вправо": ArrowRight,
  Окружность: Circle,
  Прямоугольник: RectangleHorizontal,
  Текст: Type,
  Изображение: ImageIcon,
  Таблица: Table,
  Комментарий: MessageSquare,
  Смайлик: Smile,
  Эмодзи: Smile,
  Значок: Star,
  Стикер: Diamond,
  Диапазон: Ruler,
  Увеличение: ZoomIn,
  Сигнал: AlarmClock,
};
const paths: Partial<Record<Tool, string>> = {
  Курсор: "M12 1v7m0 8v7M1 12h7m8 0h7",
  Тренд: "M4 20L20 4",
  Луч: "M4 20L23 1",
  "Линия данных": "M4 20L20 4M14 13h8v7h-8z",
  "Удлинённая линия": "M1 23L23 1",
  "Угол тренда": "M3 19L20 3M3 19h19M13 19q0-5-3-7",
  Уровень: "M1 12h22",
  "Горизонтальный луч": "M3 12h20",
  Вертикаль: "M12 1v22",
  "Перекрещенные линии": "M12 1v22M1 12h22",
  "Параллельный канал": "M2 14L16 2M8 22L22 10",
  "Регрессионный тренд": "M2 13L20 2v9L2 22zM2 17L20 6",
  "Плоский верх/низ": "M2 6h20M2 21L22 12",
  "Расходящийся канал": "M2 9L22 2M2 15L22 22",
  Фибоначчи: "M2 3h20M2 9h20M2 15h20M2 21h20",
  "Паттерн XABCD": "M3 19L6 4L20 18L18 6Z",
  Лонг: "M2 4h20M2 17h20M2 21h20M11 8v5h4",
  Шорт: "M2 3h20M2 7h20M2 21h20M14 11h-4v3h4v3h-4",
  Треугольник: "M3 20L10 3L22 20Z",
  Ломаная: "M2 18L8 6L14 17L22 4",
  Траектория: "M2 18L8 6L14 17L22 4M15 4h7v7",
};
function Icon({ tool }: { tool: Tool }) {
  const Icon = icons[tool];
  if (Icon) return <Icon size={20} strokeWidth={1.5} />;
  const path =
    paths[tool] ??
    (forks.some((k) => k === tool)
      ? "M2 22L22 2M3 13L11 21M3 13L15 1M11 21L23 9"
      : patternsLabelsIcon(tool));
  if (!path) return <ChartNoAxesCombined size={19} strokeWidth={1.4} />;
  const dots =
    tool === "Уровень" || tool === "Вертикаль" || tool === "Перекрещенные линии"
      ? [[12, 12]]
      : tool === "Горизонтальный луч"
        ? [[3, 12]]
        : tool === "Фибоначчи"
          ? [
              [2, 21],
              [22, 9],
            ]
          : tool === "Паттерн XABCD"
            ? [
                [3, 19],
                [6, 4],
                [20, 18],
                [18, 6],
              ]
            : tool === "Параллельный канал"
              ? [
                  [2, 14],
                  [16, 2],
                  [8, 22],
                ]
              : tool === "Луч" || tool === "Удлинённая линия"
                ? [
                    [5, 19],
                    [15, 9],
                  ]
                : ["Тренд", "Линия данных"].includes(tool)
                  ? [
                      [4, 20],
                      [20, 4],
                    ]
                  : [];
  return (
    <svg
      width="21"
      height="21"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.45"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={path} />
      {dots.map(([x, y]) => (
        <circle key={x + "-" + y} cx={x} cy={y} r={1.9} fill="var(--bg)" />
      ))}
    </svg>
  );
}
function patternsLabelsIcon(t: Tool) {
  if (fibonacci.some((k) => k === t) || gann.some((k) => k === t))
    return "M2 21L8 3M2 21L16 3M2 21L22 8M2 21L22 16";
  if (notes.some((k) => k === t))
    return "M2 4h20v13H9l-5 5v-5H2zM6 9h12M6 13h7";
  if (patterns.some((k) => k === t) || waves.some((k) => k === t))
    return paths["Паттерн XABCD"];
}
function Popup({
  label,
  children,
  body,
}: {
  label: string;
  children: ReactNode;
  body: (close: () => void) => ReactNode;
}) {
  const { trigger, panel, position, open, close } = usePicker(316, "side");
  return (
    <div className="ts-tool-slot">
      {children}
      <button
        ref={trigger}
        aria-label={label}
        title={label}
        className="ts-tool-more"
        aria-expanded={!!position}
        onClick={position ? close : open}
      >
        <ChevronRight size={12} />
      </button>
      {position && (
        <div
          ref={panel}
          style={position}
          role="dialog"
          aria-label={label}
          className="ts-draw-menu"
          onKeyDown={(e) => {
            e.stopPropagation();
            if (!["ArrowUp", "ArrowDown"].includes(e.key)) return;
            e.preventDefault();
            const items = [
              ...e.currentTarget.querySelectorAll<HTMLButtonElement>(
                ".ts-tool-choice",
              ),
            ];
            const i = items.indexOf(
              document.activeElement as HTMLButtonElement,
            );
            items[
              (i + (e.key === "ArrowUp" ? -1 : 1) + items.length) % items.length
            ]?.focus();
          }}
        >
          {body(close)}
        </div>
      )}
    </div>
  );
}
type Props = {
  s: Settings;
  patch: (p: Partial<Settings>) => void;
  tool: Tool;
  select: (t: Tool) => void;
  hidden: boolean;
  hide: () => void;
  clear: () => void;
  canClear: boolean;
  hideIndicators: () => void;
  noIndicators: boolean;
  clearIndicators: () => void;
  children: ReactNode;
};
export default function DrawingToolbar({
  s,
  patch,
  tool,
  select,
  hidden,
  hide,
  clear,
  canClear,
  hideIndicators,
  noIndicators,
  clearIndicators,
  children,
}: Props) {
  const [last, remember] = useState<Record<string, Tool>>({});
  const [drag, move] = useState<Settings["palette"]>();
  const origin = useRef<{ x: number; y: number } | undefined>(undefined);
  const [confirm, ask] = useState(false);
  const palette = useRef<HTMLDivElement>(null);
  const pos = drag ?? s.palette;
  function pick(t: Tool) {
    const group = sections.find((groups) =>
      groups.some(([, tools]) => tools.includes(t)),
    );
    if (group) remember((v) => ({ ...v, [group[0][0]]: t }));
    select(t);
  }
  function pin(t: Tool) {
    patch({
      pins: s.pins.includes(t) ? s.pins.filter((v) => v !== t) : [...s.pins, t],
      showPins: true,
    });
  }
  function button(t: Tool, favorite = false) {
    const name = names[t] ?? t;
    return (
      <button
        key={t}
        aria-label={favorite ? "Избранное · " + name : t}
        title={name}
        aria-pressed={tool === t}
        onClick={() => pick(t)}
      >
        <Icon tool={t} />
      </button>
    );
  }
  function options(entries: [string, () => void, boolean?][]) {
    return function renderOptions(close: () => void) {
      return (
        <>
          {entries.map(([label, action, active]) => (
            <button
              key={label}
              className="ts-tool-choice"
              onClick={() => {
                action();
                close();
              }}
            >
              {label}
              {active && <Check size={16} />}
            </button>
          ))}
        </>
      );
    };
  }
  const paletteVisible = s.showPins && s.pins.length > 0;
  return (
    <>
      <div
        className="ts-tools"
        role="toolbar"
        aria-label="Рисование"
        aria-orientation="vertical"
      >
        {sections.map((groups) => {
          const heading = groups[0][0];
          const current = groups.some(([, tools]) => tools.includes(tool))
            ? tool
            : (last[heading] ?? groups[0][1][0]);
          return (
            <Popup
              key={heading}
              label={heading === "Фибоначчи" ? "Фибоначчи и Ганн" : heading}
              body={(close) =>
                groups.map(([title, tools]) => (
                  <div key={title}>
                    <h4>{title}</h4>
                    {tools.map((t) => {
                      const name = names[t] ?? t,
                        pinned = s.pins.includes(t),
                        shortcut = isDrawing(t) && shortcuts[t];
                      return (
                        <div className="ts-tool-entry" key={t}>
                          <button
                            className="ts-tool-choice"
                            aria-pressed={t === tool}
                            onClick={() => {
                              pick(t);
                              close();
                            }}
                          >
                            <Icon tool={t} />
                            {name}
                            {shortcut && <kbd>Alt {shortcut}</kbd>}
                          </button>
                          <button
                            className="ts-tool-pin"
                            aria-label={
                              (pinned
                                ? "Убрать из избранного · "
                                : "В избранное · ") + name
                            }
                            aria-pressed={pinned}
                            onClick={() => pin(t)}
                          >
                            <Star
                              size={15}
                              fill={pinned ? "currentColor" : "none"}
                            />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                ))
              }
            >
              {button(current)}
            </Popup>
          );
        })}
        <hr aria-hidden="true" />
        {button("Сигнал")}
        {button("Диапазон")}
        {button("Увеличение")}
        <hr aria-hidden="true" />
        <Popup
          label="Режим магнита"
          body={options([
            [
              "Сильный магнит",
              () => patch({ magnet: true, weakMagnet: false }),
              s.magnet && !s.weakMagnet,
            ],
            [
              "Слабый магнит",
              () => patch({ magnet: true, weakMagnet: true }),
              s.magnet && s.weakMagnet,
            ],
            [
              "Привязка к индикаторам",
              () => patch({ snapStudies: !s.snapStudies }),
              s.snapStudies,
            ],
          ])}
        >
          <button
            title="Магнит к OHLC"
            aria-pressed={s.magnet}
            onClick={() => patch({ magnet: !s.magnet })}
          >
            <Magnet />
          </button>
        </Popup>
        <button
          title="Оставаться в режиме рисования"
          aria-pressed={s.repeatTool}
          onClick={() => patch({ repeatTool: !s.repeatTool })}
        >
          <PenLine />
        </button>
        <button
          title={
            s.lockDrawings
              ? "Разблокировать все рисунки"
              : "Заблокировать все рисунки"
          }
          aria-pressed={s.lockDrawings}
          onClick={() => {
            select("Курсор");
            patch({ lockDrawings: !s.lockDrawings });
          }}
        >
          {s.lockDrawings ? <Lock /> : <Unlock />}
        </button>
        <Popup
          label="Видимость объектов"
          body={options([
            [hidden ? "Показать рисунки" : "Скрыть рисунки", hide],
            [
              noIndicators ? "Показать индикаторы" : "Скрыть индикаторы",
              hideIndicators,
            ],
            [
              "Рисунки и индикаторы",
              () => {
                hide();
                if (noIndicators === hidden) hideIndicators();
              },
            ],
          ])}
        >
          <button
            title={hidden ? "Показать рисунки" : "Скрыть рисунки"}
            onClick={hide}
          >
            {hidden ? <EyeOff /> : <Eye />}
          </button>
        </Popup>
        <button
          title="Показывать новые рисунки на всех графиках инструмента"
          aria-pressed={s.linkDrawings}
          onClick={() => patch({ linkDrawings: !s.linkDrawings })}
        >
          {s.linkDrawings ? <Link2 /> : <Link2Off />}
        </button>
        <hr aria-hidden="true" />
        <Popup
          label="Удаление объектов"
          body={options([
            ["Удалить рисунки", () => ask(true)],
            ["Удалить индикаторы", clearIndicators],
          ])}
        >
          <button
            title="Удалить незакреплённые рисунки"
            disabled={!canClear}
            onClick={() => ask(true)}
          >
            <Trash2 />
          </button>
        </Popup>
        {confirm && (
          <div
            className="ts-draw-menu ts-draw-confirm"
            role="dialog"
            aria-label="Удаление рисунков"
          >
            <h4>Удалить незакреплённые рисунки?</h4>
            <button
              onClick={() => {
                clear();
                ask(false);
              }}
              disabled={!canClear}
            >
              Удалить
            </button>
            <button onClick={() => ask(false)}>Отмена</button>
          </div>
        )}
        {children}
        <button
          className="ts-fav-toggle"
          disabled={!s.pins.length}
          title={
            s.pins.length
              ? "Избранные инструменты"
              : "Добавьте инструмент в избранное с помощью звезды в меню"
          }
          aria-pressed={paletteVisible}
          onClick={() => patch({ showPins: !s.showPins })}
        >
          <Star />
        </button>
      </div>
      {paletteVisible && (
        <div
          role="toolbar"
          aria-label="Избранные инструменты"
          ref={palette}
          className="ts-palette"
          style={
            pos
              ? {
                  left:
                    "clamp(48px," +
                    pos.x +
                    "px,100% - min(100% - 104px," +
                    (27 + 30 * s.pins.length) +
                    "px))",
                  top: "clamp(0px," + pos.y + "px,100% - 40px)",
                  transform: "none",
                }
              : undefined
          }
        >
          <button
            title="Переместить панель"
            className="ts-grip"
            onPointerDown={(e) => {
              const el = palette.current!;
              const r = el.getBoundingClientRect();
              const parent = el.parentElement!.getBoundingClientRect();
              origin.current = {
                x: e.clientX - r.left + parent.left,
                y: e.clientY - r.top + parent.top,
              };
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              if (!origin.current) return;
              const el = palette.current!,
                parent = el.parentElement!;
              move({
                x: Math.max(
                  48,
                  Math.min(
                    parent.clientWidth - el.offsetWidth,
                    e.clientX - origin.current.x,
                  ),
                ),
                y: Math.max(
                  0,
                  Math.min(
                    parent.clientHeight - el.offsetHeight,
                    e.clientY - origin.current.y,
                  ),
                ),
              });
            }}
            onPointerUp={() => {
              if (drag) patch({ palette: drag });
              origin.current = undefined;
              move(undefined);
            }}
            onPointerCancel={() => {
              origin.current = undefined;
              move(undefined);
            }}
            onDoubleClick={() => patch({ palette: undefined })}
          >
            <GripVertical />
          </button>
          <div>{s.pins.map((t) => button(t, true))}</div>
        </div>
      )}
    </>
  );
}
