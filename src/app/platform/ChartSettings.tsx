import { useEffect, useRef, useState } from "react";
import {
  AlarmClock,
  ChartCandlestick,
  ChartNoAxesCombined,
  Check,
  Palette,
  Rows3,
  SlidersHorizontal,
  X,
} from "lucide-react";
import {
  defaultView,
  initial,
  styles,
  scales,
  zoneLabel,
  type Appearance,
  type Settings,
  type ChartView,
} from "./market";

const sections = [
  ["Инструмент", ChartCandlestick],
  ["Строка статуса", Rows3],
  ["Шкалы и линии", SlidersHorizontal],
  ["Оформление", Palette],
  ["Торговля", ChartNoAxesCombined],
  ["Оповещения", AlarmClock],
] as const;
type Shared = Pick<Settings, "light" | "risk" | "rr" | "notifications">;
type Props = {
  current: ChartView;
  shared: Shared;
  index: number;
  count: number;
  onClose: () => void;
  onSave: (view: ChartView, shared: Shared, all: boolean) => void;
};
export default function ChartSettings({
  current,
  shared,
  index,
  count,
  onClose,
  onSave,
}: Props) {
  const node = useRef<HTMLDialogElement>(null);
  const [tab, select] = useState(0);
  const [view, set] = useState(current);
  const [global, update] = useState<Shared>(() => ({
    light: shared.light,
    notifications: shared.notifications,
    risk: shared.risk,
    rr: shared.rr,
  }));
  const a = view.appearance;
  const change = (delta: Partial<Appearance>) =>
    set({ ...view, appearance: { ...a, ...delta } });
  const valid =
    Number.isFinite(global.risk) &&
    global.risk > 0 &&
    Number.isFinite(global.rr) &&
    global.rr > 0;
  useEffect(() => {
    const dialog = node.current!;
    if (dialog.showModal) dialog.showModal();
    else dialog.open = true;
    return () => dialog.close?.();
  }, []);
  function check(key: keyof Appearance, text: string) {
    return (
      <label>
        <input
          type="checkbox"
          checked={!!a[key]}
          onChange={(e) => change({ [key]: e.target.checked })}
        />
        {text}
      </label>
    );
  }
  function color(key: "up" | "down" | "line", text: string) {
    return (
      <label>
        {text}
        <input
          type="color"
          value={a[key]}
          onChange={(e) => change({ [key]: e.target.value })}
        />
      </label>
    );
  }
  function reset() {
    if (tab === 4) update({ ...global, risk: initial.risk, rr: initial.rr });
    else if (tab === 5)
      update({ ...global, notifications: initial.notifications });
    else {
      const keys = (
        [
          [
            "up",
            "down",
            "line",
            "previousClose",
            "hideOpen",
            "thin",
            "wicks",
            "borders",
            "precision",
            "offset",
          ],
          ["venue", "ohlc", "volume"],
          ["priceLine", "lastPrice"],
          ["vertical", "horizontal"],
        ] as const
      )[tab];
      change(
        Object.fromEntries(
          keys.map((key) => [key, defaultView.appearance[key]]),
        ),
      );
      if (tab === 2)
        set((v) => ({ ...v, scale: defaultView.scale, inverted: false }));
      if (tab === 3) update({ ...global, light: false });
    }
  }
  return (
    <dialog
      ref={node}
      className="ts-config"
      aria-label="Настройки"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") {
          e.preventDefault();
          onClose();
        }
      }}
    >
      <div className="ts-config-head">
        <h2>Настройки</h2>
        {count > 1 && <small>График {index + 1}</small>}
        <button aria-label="Закрыть настройки" onClick={onClose}>
          <X />
        </button>
      </div>
      <div className="ts-config-body">
        <div className="ts-config-nav">
          {sections.map(([title, Icon], i) => (
            <button
              key={title}
              aria-pressed={tab === i}
              onClick={() => select(i)}
            >
              <Icon size={17} />
              {title}
            </button>
          ))}
        </div>
        <div key={tab} className="ts-config-fields">
          {tab === 0 && (
            <>
              <label>
                Тип графика
                <select
                  value={view.style}
                  onChange={(e) =>
                    set({
                      ...view,
                      style: e.target.value as ChartView["style"],
                    })
                  }
                >
                  {styles.map((s) => (
                    <option key={s} value={s}>
                      {s === "Свечи"
                        ? "Японские свечи"
                        : s === "Полые свечи"
                          ? "Пустые свечи"
                          : s}
                    </option>
                  ))}
                </select>
              </label>
              <h3>{view.style === "Бары" ? "Бары" : "Цвета и линии"}</h3>
              {view.style === "Бары" && (
                <>
                  {check(
                    "previousClose",
                    "Цвет баров по цене предыдущего закрытия",
                  )}
                  {check("hideOpen", "Не отображать цену открытия")}
                </>
              )}
              {color("up", "Цвет роста")}
              {color("down", "Цвет падения")}
              {view.style === "Бары" ? (
                check("thin", "Тонкие бары")
              ) : (
                <>
                  {" "}
                  {[
                    "Свечи",
                    "Хейкен Аши",
                    "Полые свечи",
                    "Свечи объёма",
                  ].includes(view.style) && check("wicks", "Тени свечей")}
                  {["Свечи", "Хейкен Аши"].includes(view.style) &&
                    check("borders", "Границы свечей")}
                  {[
                    "Линия",
                    "Линия с точками",
                    "Ступенчатая линия",
                    "Область",
                    "Область HLC",
                  ].includes(view.style) && color("line", "Цвет линии")}
                </>
              )}
              <h3>Настройка данных</h3>
              <label>
                Точность
                <select
                  value={a.precision}
                  onChange={(e) => change({ precision: +e.target.value })}
                >
                  <option value={-1}>По умолчанию</option>
                  {Array.from({ length: 11 }, (_, i) => (
                    <option key={i} value={i}>
                      {i === 0 ? "1" : "0." + "0".repeat(i - 1) + "1"}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Часовой пояс
                <select
                  value={a.offset}
                  onChange={(e) => change({ offset: +e.target.value })}
                >
                  {Array.from({ length: 27 }, (_, i) => i - 12).map((n) => (
                    <option key={n} value={n}>
                      {zoneLabel(n)}
                      {n === 3 ? " · Минск, Москва" : ""}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
          {tab === 1 && (
            <>
              <h3>Данные на графике</h3>
              {check("venue", "Биржа")}
              {check("ohlc", "Открытие, максимум, минимум и закрытие")}
              {check("volume", "Объём свечи")}
            </>
          )}
          {tab === 2 && (
            <>
              <h3>Шкала цены</h3>
              <label>
                Шкала цены
                <select
                  value={view.scale}
                  onChange={(e) =>
                    set({
                      ...view,
                      scale: e.target.value as ChartView["scale"],
                    })
                  }
                >
                  {scales.map((scale) => (
                    <option key={scale}>{scale}</option>
                  ))}
                </select>
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={view.inverted}
                  onChange={(e) => set({ ...view, inverted: e.target.checked })}
                />
                Инверсия
              </label>
              {check("priceLine", "Линия последней цены")}
              {check("lastPrice", "Последняя цена на шкале")}
            </>
          )}
          {tab === 3 && (
            <>
              <h3>Сетка графика</h3>
              {check("horizontal", "Горизонтальные линии")}
              {check("vertical", "Вертикальные линии")}
              <h3>Весь терминал</h3>
              <label>
                <input
                  type="checkbox"
                  checked={global.light}
                  onChange={(e) =>
                    update({ ...global, light: e.target.checked })
                  }
                />
                Светлая тема
              </label>
            </>
          )}
          {tab === 4 && (
            <>
              <h3>Расчёт позиции во всём терминале</h3>
              {(["risk", "rr"] as const).map((key) => (
                <label key={key}>
                  {key === "risk" ? "Риск в долларах" : "Прибыль / риск"}
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={global[key] || ""}
                    onChange={(e) =>
                      update({ ...global, [key]: +e.target.value })
                    }
                  />
                </label>
              ))}
              <p>Соотношение прибыли и риска применяется к новым позициям.</p>
            </>
          )}
          {tab === 5 && (
            <>
              <h3>Сигналы во всём терминале</h3>
              <label>
                <input
                  type="checkbox"
                  checked={global.notifications}
                  onChange={(e) =>
                    update({ ...global, notifications: e.target.checked })
                  }
                />
                Уведомления браузера
              </label>
              <p>
                Всплывающее окно в терминале появляется при пересечении уровня
                на любой открытой паре. Для системных уведомлений дополнительно
                разрешите их в браузере. При закрытом терминале сигналы не
                отслеживаются.
              </p>
            </>
          )}
          {!valid && (
            <p role="alert">
              В разделе «Торговля» укажите значения больше нуля.
            </p>
          )}
        </div>
      </div>
      <div className="ts-config-actions">
        <button onClick={reset} title="Сбросить текущий раздел">
          Сбросить
        </button>
        {count > 1 && (
          <button disabled={!valid} onClick={() => onSave(view, global, true)}>
            Применить ко всем
          </button>
        )}
        <button onClick={onClose}>Отмена</button>
        <button
          className="ts-confirm"
          disabled={!valid}
          onClick={() => onSave(view, global, false)}
        >
          <Check size={14} />
          ОК
        </button>
      </div>
    </dialog>
  );
}
