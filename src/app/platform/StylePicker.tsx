import { Check, ChevronDown } from "lucide-react";
import { styles, type ChartStyle } from "./market";
import { usePicker } from "./usePicker";

const paths: Record<ChartStyle, string> = {
  Бары: "M6 4v17M2 15h4m0-7h4M17 2v17m-4-12h4m0 7h4",
  Свечи: "M6 4v16M17 2v20M3 9h6v7H3zM14 5h6v8h-6z",
  "Полые свечи":
    "M6 4v5m0 7v4M17 2v3m0 8v9M3 9h6v7H3zM14 5h6v8h-6zM14 9l4-4m-4 8 6-6m-4 6 4-4",
  "Свечи объёма": "M4 5v4m0 7v4M16 2v4m0 9v7M2 9h4v7H2zM11 6h10v9H11z",
  Линия: "M2 19l7-10 5 5 8-11",
  "Линия с точками":
    "M2 19l6-8m3-1 2 3m3-1 6-9M9 7a2 2 0 1 0 .1 0M14 12a2 2 0 1 0 .1 0",
  "Ступенчатая линия": "M2 20h5V9h5v5h5V4h5",
  Область: "M2 19l7-10 5 5 8-11v18H2z",
  "Область HLC": "M2 12l7-9 5 5 8-6M2 17l7-9 5 5 8-6M2 22l7-9 5 5 8-6",
  "Базовая линия": "M2 17l6-10 7 11 7-14M1 12h3m3 0h3m4 0h3m3 0h3",
  Столбцы: "M2 10h4v11H2zM10 3h4v18h-4zM18 14h4v7h-4z",
  "Мин-Макс": "M3 4h6v13H3zM15 8h6v13h-6z",
  "Хейкен Аши": "M5 3v4m0 10v4M2 7h6v10H2zM12 5h10M12 10h7M12 15h10M12 20h7",
};
function label(style: ChartStyle) {
  return style === "Свечи"
    ? "Японские свечи"
    : style === "Полые свечи"
      ? "Пустые свечи"
      : style;
}
function Icon({ style }: { style: ChartStyle }) {
  return (
    <svg
      aria-hidden="true"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill={style === "Свечи" ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinejoin="round"
    >
      <path d={paths[style]} />
    </svg>
  );
}
export default function StylePicker({
  current,
  onPick,
}: {
  current: ChartStyle;
  onPick: (style: ChartStyle) => void;
}) {
  const { trigger, panel, position, open, close } = usePicker(256, 510);
  return (
    <>
      <button
        ref={trigger}
        title={"Вид графика · " + label(current)}
        aria-label="Вид графика"
        aria-haspopup="dialog"
        aria-expanded={!!position}
        onClick={position ? close : open}
      >
        <Icon style={current} />
        <ChevronDown size={13} />
      </button>
      {position && (
        <div
          ref={panel}
          className="ts-style-menu"
          style={position}
          role="dialog"
          aria-label="Тип графика"
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
            e.preventDefault();
            const buttons = Array.from(
              e.currentTarget.querySelectorAll("button"),
            );
            const index = buttons.findIndex(
              (b) => b === document.activeElement,
            );
            buttons[
              (index + (e.key === "ArrowUp" ? -1 : 1) + buttons.length) %
                buttons.length
            ].focus();
          }}
        >
          {styles.map((style) => (
            <button
              key={style}
              className={
                ["Линия", "Область", "Столбцы", "Хейкен Аши"].includes(style)
                  ? "ts-group-start"
                  : undefined
              }
              aria-pressed={style === current}
              onClick={() => {
                onPick(style);
                close();
              }}
            >
              <Icon style={style} />
              {label(style)}
              {style === current && <Check size={15} />}
            </button>
          ))}
        </div>
      )}
    </>
  );
}
