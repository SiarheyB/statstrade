import { usePicker } from "./usePicker";
import { ChevronDown } from "lucide-react";
import { areaAt, chartCount, groups, gridStyle, type Layout } from "./layouts";

import type { SyncSettings } from "./market";

const switches = [
  ["instrument", "Инструмент", "Менять пару и биржу сразу во всех окнах"],
  [
    "interval",
    "Интервал",
    "Применять интервал выбранного графика ко всем окнам",
  ],
  [
    "crosshair",
    "Перекрестие",
    "Показывать время курсора на всех графиках и цену на графиках одной пары",
  ],
  [
    "time",
    "Время",
    "По щелчку перемещать остальные окна к выбранной свече без изменения масштаба",
  ],
  [
    "range",
    "Диапазон дат",
    "Согласовать начало и конец видимого периода в пределах загруженной истории",
  ],
] as const;
function Preview({ layout }: { layout: Layout }) {
  return (
    <span
      aria-hidden="true"
      className={
        layout.rows > 5 || layout.columns > 6
          ? "ts-mini-grid dense"
          : "ts-mini-grid"
      }
      style={gridStyle(layout)}
    >
      {Array.from({ length: layout.count }, (_, i) => (
        <span key={i} style={{ gridArea: areaAt(i) }} />
      ))}
    </span>
  );
}

export default function LayoutPicker({
  current,
  sync,
  onToggle,
  onPick,
}: {
  current: Layout;
  sync: SyncSettings;
  onToggle: (option: keyof SyncSettings) => void;
  onPick: (layout: Layout) => void;
}) {
  const { trigger, panel, position, open, close } = usePicker(418, 720);
  return (
    <>
      <button
        className="ts-layout-trigger"
        ref={trigger}
        title={"Раскладка · " + current.label}
        aria-label="Раскладка"
        aria-expanded={!!position}
        aria-haspopup="dialog"
        onClick={() => (position ? close() : open())}
      >
        <Preview layout={current} />
        {chartCount(current.count)}
        <ChevronDown size={15} />
      </button>
      {position && (
        <div
          ref={panel}
          role="dialog"
          aria-label="Расположение графиков"
          className="ts-layout-menu"
          style={position}
          onKeyDown={(e) => e.stopPropagation()}
        >
          <strong>Расположение графиков</strong>
          <div className="ts-layout-patterns">
            {groups.map((row) => (
              <div key={row[0].count} className="ts-layout-row">
                <span>{row[0].count}</span>
                {row.map((layout) => (
                  <button
                    type="button"
                    key={layout.id}
                    title={layout.label}
                    aria-label={chartCount(layout.count) + " · " + layout.label}
                    aria-pressed={current.id === layout.id}
                    onClick={() => {
                      onPick(layout);
                      close();
                    }}
                  >
                    <Preview layout={layout} />
                  </button>
                ))}
              </div>
            ))}
          </div>
          <div className="ts-link-options">
            <strong>Синхронизировать на всех графиках</strong>
            {switches.map(([id, label, hint]) => (
              <button
                type="button"
                key={id}
                role="switch"
                aria-checked={sync[id]}
                aria-label={label}
                title={hint}
                onClick={() => onToggle(id)}
              >
                {label}
                <span aria-hidden="true" />
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
