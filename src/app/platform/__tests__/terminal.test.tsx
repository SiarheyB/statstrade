import { groups, layoutFor, areaAt, dividers, resizeTracks } from "../layouts";
import { beforeEach, vi, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import Client from "../Terminal";
import { initial, preferences } from "../market";

const state = vi.hoisted(() => ({ price: 100 }));
vi.mock("next/dynamic", () => ({
  default:
    () =>
    ({ pick }: { pick: (p: { price: number; time: number }) => void }) => (
      <button onClick={() => pick({ price: 101, time: 60 })}>Свеча</button>
    ),
}));
vi.mock("../feed", () => ({
  useFeed: () => ({
    series: { "1h": [{ close: state.price }], "15m": [{ close: state.price }] },
    errors: [],
    streaming: true,
  }),
  useQuotes: () => ({
    list: [
      { symbol: "BTCUSDT", price: 100, turnover: 120, change: 1 },
      { symbol: "ETHUSDT", price: 11, turnover: 50, change: -1 },
    ],
  }),
}));
const key = "tradestats.terminal.1";
function Terminal() {
  let settings = initial;
  try {
    settings = preferences.parse(
      JSON.parse(localStorage.getItem(key) ?? "null"),
    );
  } catch {}
  return (
    <Client
      settings={settings}
      persist={(next) => localStorage.setItem(key, JSON.stringify(next))}
    />
  );
}
const stored = () => JSON.parse(localStorage.getItem(key)!);
beforeEach(() => {
  localStorage.clear();
  state.price = 100;
});
it("восстанавливает раскладку, настройки и рисунки, позволяет отменить уровень", () => {
  localStorage.setItem(key, JSON.stringify({ ...initial, count: 2 }));
  const ui = render(<Terminal />);
  expect(screen.getAllByText("Свеча")).toHaveLength(2);
  fireEvent.click(screen.getByLabelText("Линии тренда"));
  fireEvent.click(screen.getByText("Горизонтальная линия"));
  fireEvent.click(screen.getAllByText("Свеча")[0]);
  expect(stored().marks["Binance Spot/BTCUSDT"]).toHaveLength(1);
  fireEvent.click(screen.getByTitle("Тема"));
  expect(stored().light).toBe(true);
  ui.unmount();
  render(<Terminal />);
  fireEvent.click(screen.getByTitle("Отменить рисунок"));
  expect(stored().marks["Binance Spot/BTCUSDT"]).toHaveLength(0);
});
it("фильтрует пары и меняет инструмент и индикаторы", () => {
  localStorage.setItem(key, "broken");
  render(<Terminal />);
  fireEvent.change(screen.getByLabelText("Поиск"), {
    target: { value: "eth" },
  });
  expect(screen.queryByText("BTC")).toBeNull();
  fireEvent.click(screen.getByText("ETH"));
  expect(stored().symbol).toBe("ETHUSDT");
  fireEvent.click(screen.getByText(/Индикаторы/));
  fireEvent.click(screen.getByText("VWAP"));
  expect(stored().indicators).toContain("VWAP");
  expect(screen.getByLabelText("Поиск").closest("aside")).toContainElement(
    screen.getByLabelText("Биржа"),
  );
  fireEvent.change(screen.getByLabelText("Биржа"), {
    target: { value: "Bybit Spot" },
  });
  expect(stored().venue).toBe("Bybit Spot");
});
it("оповещает только о пересечении уровня выбранной пары", async () => {
  const ui = render(<Terminal />);
  fireEvent.click(screen.getByLabelText("Сигнал"));
  fireEvent.click(screen.getByText("Свеча"));
  state.price = 102;
  ui.rerender(<Terminal />);
  expect(await screen.findByText(/BTCUSDT пересёк 101/)).toBeInTheDocument();
  expect(stored().marks["Binance Spot/BTCUSDT"]).toHaveLength(0);
});
it("показывает избранное, меняет порядок сортировки и сворачивает скринер", () => {
  render(<Terminal />);
  fireEvent.click(screen.getByTitle("Избранное ETHUSDT"));
  fireEvent.click(screen.getByText("Избранное"));
  expect(screen.queryByText("ETH")).toBeNull();
  fireEvent.click(screen.getByText("Скринер"));
  fireEvent.click(screen.getByText("Пара"));
  fireEvent.click(screen.getByText(/Оборот/));
  fireEvent.click(screen.getByText(/24 ч/));
  fireEvent.click(screen.getByText(/24 ч/));
  expect(screen.getAllByText(/^(BTC|ETH)$/)[0].textContent).toBe("ETH");
  fireEvent.click(screen.getByTitle("Скрыть"));
  expect(screen.queryByLabelText("Поиск")).toBeNull();
  fireEvent.click(screen.getByTitle("Скринер"));
  expect(screen.getByLabelText("Поиск")).toBeVisible();
});
it("хранит интервалы независимо и отменяет рисование клавишей Escape", () => {
  render(<Terminal />);
  fireEvent.click(screen.getByLabelText("Раскладка"));
  fireEvent.click(screen.getByTitle("Рядом"));
  fireEvent.pointerDown(screen.getByLabelText("Интервал 2"));
  fireEvent.click(screen.getByRole("button", { name: "1d" }));
  expect(screen.queryByRole("combobox", { name: /Интервал/ })).toBeNull();
  expect(screen.getByLabelText("Интервал 2")).toHaveTextContent("1d");
  expect(stored().intervals.slice(0, 2)).toEqual(["1h", "1d"]);
  fireEvent.pointerDown(screen.getByLabelText("Интервал 1"));
  fireEvent.click(screen.getByRole("button", { name: "15m" }));
  expect(stored().intervals.slice(0, 2)).toEqual(["15m", "1d"]);
  fireEvent.click(screen.getByTitle("Вся история"));
  fireEvent.click(screen.getByLabelText("Тренд"));
  fireEvent.click(screen.getByText("Свеча"));
  fireEvent.keyDown(window, { key: "Escape" });
  expect(screen.getByLabelText("Курсор")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  fireEvent.click(screen.getByText(/Индикаторы/));
  fireEvent.click(screen.getByTitle("Закрыть"));
  expect(screen.queryByText("VWAP")).toBeNull();
});
it("сохраняет риск и R/R, не допускает нулевой риск и удаляет отметку", () => {
  render(<Terminal />);
  const footer = document.querySelector("footer")!;
  expect(footer.querySelector("input")).toBeNull();
  expect(footer).not.toHaveTextContent(/UTC|Риск|R\/R/);
  fireEvent.click(screen.getByTitle("Настройки"));
  fireEvent.click(screen.getByText("Торговля"));
  fireEvent.change(screen.getByLabelText("Риск в долларах"), {
    target: { value: "0" },
  });
  expect(screen.getByText("ОК")).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Риск в долларах"), {
    target: { value: "25" },
  });
  fireEvent.change(screen.getByLabelText("Прибыль / риск"), {
    target: { value: "2" },
  });
  fireEvent.click(screen.getByText("ОК"));
  expect(stored().risk).toBe(25);
  expect(stored().rr).toBe(2);
  fireEvent.click(screen.getByLabelText("Линии тренда"));
  fireEvent.click(screen.getByText("Горизонтальная линия"));
  fireEvent.click(screen.getByText("Свеча"));
  fireEvent.click(screen.getByTitle("Удалить"));
  expect(stored().marks["Binance Spot/BTCUSDT"]).toHaveLength(0);
});
it("отменяет удаление и повторяет действие, не затрагивая другие пары", () => {
  render(<Terminal />);
  const items = () => stored().marks["Binance Spot/BTCUSDT"];
  for (const kind of ["Фибоначчи", "Диапазон"]) {
    fireEvent.click(screen.getByLabelText(kind));
    fireEvent.click(screen.getByText("Свеча"));
    fireEvent.click(screen.getByText("Свеча"));
  }
  expect(items()).toHaveLength(2);
  fireEvent.click(screen.getAllByTitle("Удалить")[0]);
  expect(items()[0].kind).toBe("Диапазон");
  fireEvent.keyDown(window, { ctrlKey: true, code: "KeyZ" });
  expect(items()).toHaveLength(2);
  fireEvent.click(screen.getByTitle("Повторить рисунок"));
  expect(items()).toHaveLength(1);
  fireEvent.click(screen.getByText("ETH"));
  expect(screen.getByTitle("Повторить рисунок")).toBeDisabled();
});
it("restores a chart template without replacing the active symbol", () => {
  render(<Terminal />);
  fireEvent.click(screen.getByTitle("Вид и шаблоны"));
  fireEvent.click(screen.getByLabelText("Вид графика"));
  fireEvent.click(screen.getByRole("button", { name: "Бары" }));
  fireEvent.click(screen.getByTitle("Настройки"));
  fireEvent.click(screen.getByText("Шкалы и линии"));
  fireEvent.change(screen.getByLabelText("Шкала цены"), {
    target: { value: "Проценты" },
  });
  fireEvent.click(screen.getByText("Инверсия"));
  fireEvent.click(screen.getByText("ОК"));
  fireEvent.change(screen.getByLabelText("Имя шаблона"), {
    target: { value: "Обзор" },
  });
  fireEvent.click(screen.getByText("Сохранить"));
  fireEvent.keyDown(window, { key: "ArrowDown" });
  fireEvent.keyDown(window, { altKey: true, code: "KeyL" });
  expect(stored()).toMatchObject({ symbol: "ETHUSDT", scale: "Логарифм" });
  fireEvent.click(screen.getByText("Обзор"));
  expect(stored()).toMatchObject({
    symbol: "ETHUSDT",
    style: "Бары",
    inverted: true,
    scale: "Проценты",
  });
  fireEvent.click(screen.getByTitle("Удалить шаблон Обзор"));
  expect(stored().layouts).toEqual([]);
  fireEvent.keyDown(window, { key: "/" });
  expect(screen.getByText("Stoch")).toBeVisible();
  fireEvent.keyDown(window, { key: "e" });
  expect(screen.getByLabelText("Поиск")).toHaveValue("e");
});
it("при обновлении старых настроек сохраняет графики без удалённого чек-листа", () => {
  localStorage.setItem(
    key,
    JSON.stringify({
      ...initial,
      count: 2,
      style: "Бары",
      checklists: { "Binance Spot/BTCUSDT": [{ task: "Новости", done: true }] },
    }),
  );
  render(<Terminal />);
  expect(screen.queryByTitle(/План сделки/)).toBeNull();
  fireEvent.keyDown(window, { altKey: true, code: "KeyK" });
  expect(screen.queryByLabelText("Пункт плана")).toBeNull();
  fireEvent.click(screen.getByTitle("Тема"));
  expect(stored()).toMatchObject({ count: 2, style: "Бары", light: true });
  expect(stored()).not.toHaveProperty("checklists");
});
it("filters quotes by change and volume", () => {
  render(<Terminal />);
  fireEvent.change(screen.getByLabelText("Динамика"), {
    target: { value: "down" },
  });
  expect(screen.queryByText("BTC")).toBeNull();
  fireEvent.click(screen.getByText("ETH"));
  fireEvent.change(screen.getByLabelText("Динамика"), {
    target: { value: "all" },
  });
  fireEvent.change(screen.getByLabelText(/Минимальный оборот/), {
    target: { value: "0.0001" },
  });
  expect(screen.queryByText("ETH")).toBeNull();
  fireEvent.click(screen.getByText("BTC"));
});
it("switches the active pane independently and restores the layout", () => {
  render(<Terminal />);
  fireEvent.click(screen.getByLabelText("Раскладка"));
  fireEvent.click(screen.getByTitle("Рядом"));
  fireEvent.click(screen.getByTitle("Развернуть окно 2"));
  expect(
    screen.getByLabelText("Интервал 1").closest("section"),
  ).toHaveAttribute("hidden");
  fireEvent.click(screen.getByRole("button", { name: "4h" }));
  expect(stored().intervals.slice(0, 2)).toEqual(["1h", "4h"]);
  fireEvent.keyDown(window, { altKey: true, key: "Enter" });
  expect(
    screen.getByLabelText("Интервал 1").closest("section"),
  ).not.toHaveAttribute("hidden");
});
it("stores text and color, protects locked drawings, and supports delete and undo", () => {
  render(<Terminal />);
  const items = () => stored().marks["Binance Spot/BTCUSDT"];
  fireEvent.click(screen.getByTitle("Магнит к OHLC"));
  expect(stored().magnet).toBe(true);
  fireEvent.click(screen.getByLabelText("Текст"));
  fireEvent.click(screen.getByText("Свеча"));
  expect(screen.getByText(/Введите текст подписи/)).toBeVisible();
  fireEvent.change(screen.getByLabelText("Подпись"), {
    target: { value: "Цель" },
  });
  fireEvent.click(screen.getByText("Свеча"));
  fireEvent.click(screen.getByTitle("Изменить рисунок"));
  fireEvent.click(screen.getByTitle("Настройки рисунка"));
  fireEvent.click(screen.getByRole("tab", { name: "Стиль" }));
  fireEvent.change(
    screen.getByLabelText("Цвет рисунка", { selector: "input" }),
    {
      target: { value: "#123456" },
    },
  );
  fireEvent.click(screen.getByRole("tab", { name: "Текст" }));
  fireEvent.change(screen.getByLabelText("Изменить подпись"), {
    target: { value: "Разворот" },
  });
  fireEvent.click(screen.getByText("Ок"));
  fireEvent.click(screen.getByTitle("Закрепить"));
  fireEvent.keyDown(window, { key: "Delete" });
  expect(items()).toMatchObject([
    { text: "Разворот", color: "#123456", locked: true },
  ]);
  fireEvent.click(screen.getByTitle("Разблокировать"));
  fireEvent.keyDown(window, { key: "Delete" });
  expect(items()).toEqual([]);
  fireEvent.click(screen.getByTitle("Отменить рисунок"));
  expect(items()).toHaveLength(1);
  fireEvent.click(screen.getByTitle("Скрыть рисунки"));
  expect(screen.getByTitle("Показать рисунки")).toBeVisible();
});
it("проверяет, что все схемы заполнены прямоугольными областями и не теряют графики", () => {
  const layouts = groups.flat();
  expect(new Set(layouts.map((l) => l.id)).size).toBe(layouts.length);
  expect(groups.map((g) => g[0].count)).toEqual([
    1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 14, 16,
  ]);
  for (const layout of layouts) {
    const rows = layout.id.split(" ");
    expect(rows.every((r) => r.length === layout.columns)).toBe(true);
    expect(new Set(rows.join("")).size).toBe(layout.count);
    for (let i = 0; i < layout.count; i++) {
      const a = areaAt(i);
      const bounds = rows.map((r) => [r.indexOf(a), r.lastIndexOf(a)]);
      const start = rows.findIndex((r) => r.includes(a)),
        end = rows.findLastIndex((r) => r.includes(a));
      expect(start).toBeGreaterThanOrEqual(0);
      for (let j = start; j <= end; j++) {
        expect(bounds[j]).toEqual(bounds[start]);
        const [x, y] = bounds[j];
        expect(rows[j].slice(x, y + 1)).toBe(a.repeat(y - x + 1));
      }
    }
  }
  expect(layoutFor(3, "unknown").id).toBe("abc");
});
it("восстанавливает расположение после перезагрузки, смены шаблона и разворачивания окна", () => {
  const choose = (option: string) => {
    fireEvent.click(screen.getByLabelText("Раскладка"));
    fireEvent.click(screen.getByRole("button", { name: option }));
  };
  const ui = render(<Terminal />);
  choose("3 графика · Большой слева");
  const areas = () =>
    screen.getByLabelText("Интервал 1").closest("section")!.parentElement!.style
      .gridTemplateAreas;
  expect(areas()).toBe('"a b" "a c"');
  expect(stored().arrangement).toBe("ab ac");
  fireEvent.click(screen.getByTitle("Вид и шаблоны"));
  fireEvent.change(screen.getByLabelText("Имя шаблона"), {
    target: { value: "Панорама" },
  });
  fireEvent.click(screen.getByText("Сохранить"));
  choose("3 графика · В столбец");
  expect(areas()).toBe('"a" "b" "c"');
  fireEvent.click(screen.getByText("Панорама"));
  expect(areas()).toBe('"a b" "a c"');
  ui.unmount();
  render(<Terminal />);
  expect(areas()).toBe('"a b" "a c"');
  fireEvent.click(screen.getByTitle("Развернуть окно 3"));
  expect(areas()).toBe('"a"');
  fireEvent.click(screen.getByTitle("Восстановить окна 3"));
  expect(areas()).toBe('"a b" "a c"');
});
it("открывает старые настройки и закрывает выбор без сброса схемы", () => {
  const legacy = JSON.parse(JSON.stringify(initial));
  delete legacy.arrangement;
  localStorage.setItem(
    key,
    JSON.stringify({ ...legacy, count: 2, symbol: "ETHUSDT" }),
  );
  render(<Terminal />);
  const trigger = screen.getByLabelText("Раскладка");
  fireEvent.click(trigger);
  expect(screen.getByTitle("Рядом")).toHaveAttribute("aria-pressed", "true");
  fireEvent.keyDown(document, { key: "Escape" });
  expect(trigger).toHaveFocus();
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(trigger);
  fireEvent.pointerDown(document.body);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(trigger).toHaveTextContent("2 графика");
  expect(screen.getByLabelText("Инструмент 1")).toHaveTextContent("ETHUSDT");
  expect(trigger.closest("header")).not.toHaveTextContent("ETHUSDT");
});
it("сохраняет независимые пары, связывает окна по активной паре и интервалу", () => {
  const ui = render(<Terminal />);
  const open = () => fireEvent.click(screen.getByLabelText("Раскладка"));
  const toggle = (name: string) =>
    fireEvent.click(screen.getByRole("switch", { name }));
  open();
  expect(
    screen.getAllByRole("switch").map((el) => el.getAttribute("aria-checked")),
  ).toEqual(["true", "false", "false", "false", "false"]);
  toggle("Инструмент");
  fireEvent.click(screen.getByTitle("Рядом"));
  fireEvent.click(screen.getByLabelText("Инструмент 2"));
  fireEvent.click(screen.getByText("ETH"));
  ui.unmount();
  render(<Terminal />);
  expect(screen.getByLabelText("Инструмент 1")).toHaveTextContent("BTCUSDT");
  expect(screen.getByLabelText("Инструмент 2")).toHaveTextContent("ETHUSDT");
  fireEvent.pointerDown(screen.getByLabelText("Интервал 2"));
  fireEvent.click(screen.getByRole("button", { name: "5m" }));
  open();
  for (const name of [
    "Инструмент",
    "Интервал",
    "Перекрестие",
    "Время",
    "Диапазон дат",
  ])
    toggle(name);
  fireEvent.click(screen.getByTitle("Сетка 4 × 4"));
  expect(screen.getByLabelText("Инструмент 1")).toHaveTextContent("ETHUSDT");
  expect(screen.getByLabelText("Интервал 16")).toHaveTextContent("5m");
  fireEvent.pointerDown(screen.getByLabelText("Интервал 2"));
  fireEvent.click(screen.getByRole("button", { name: "1h" }));
  expect(screen.getAllByText("Свеча")).toHaveLength(16);
  expect(stored().intervals).toEqual(Array(16).fill("1h"));
  expect(Object.values(stored().sync)).toEqual(Array(5).fill(true));
});
it("показывает меню видов графика в верхней панели и запоминает выбор", () => {
  const ui = render(<Terminal />);
  const open = () => fireEvent.click(screen.getByLabelText("Вид графика"));
  open();
  expect(
    screen.getByRole("button", { name: "Японские свечи" }),
  ).toHaveAttribute("aria-pressed", "true");
  fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
  expect(screen.getByRole("button", { name: "Пустые свечи" })).toHaveFocus();
  fireEvent.click(screen.getByRole("button", { name: "Свечи объёма" }));
  expect(stored().style).toBe("Свечи объёма");
  expect(screen.queryByRole("dialog")).toBeNull();
  ui.unmount();
  render(<Terminal />);
  open();
  expect(screen.getByRole("button", { name: "Свечи объёма" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.getByLabelText("Вид графика")).toHaveFocus();
});
it("отменяет черновик, сохраняет настройки баров по окнам и применяет ко всем", () => {
  const ui = render(<Terminal />);
  const open = () => fireEvent.click(screen.getByTitle("Настройки"));
  const click = (name: string) => fireEvent.click(screen.getByText(name));
  fireEvent.click(screen.getByLabelText("Раскладка"));
  fireEvent.click(screen.getByTitle("Рядом"));
  open();
  fireEvent.change(screen.getByLabelText("Тип графика"), {
    target: { value: "Бары" },
  });
  click("Тонкие бары");
  click("Отмена");
  expect(stored().views).toEqual([]);
  open();
  fireEvent.change(screen.getByLabelText("Тип графика"), {
    target: { value: "Бары" },
  });
  click("Не отображать цену открытия");
  fireEvent.change(screen.getByLabelText("Цвет роста"), {
    target: { value: "#123456" },
  });
  click("ОК");
  expect(stored().views[0]).toMatchObject({
    style: "Бары",
    appearance: { hideOpen: true, thin: true, up: "#123456" },
  });
  expect(stored().style).toBe("Свечи");
  ui.unmount();
  render(<Terminal />);
  open();
  expect(screen.getByLabelText("Не отображать цену открытия")).toBeChecked();
  click("Применить ко всем");
  expect(stored().style).toBe("Бары");
  expect(stored().views).toEqual([]);
  expect(stored().appearance.up).toBe("#123456");
  open();
  click("Сбросить");
  expect(
    screen.getByLabelText("Не отображать цену открытия"),
  ).not.toBeChecked();
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  expect(stored().appearance.hideOpen).toBe(true);
});
it("показывает управление графиками в шапке и разделители только на границах окон", () => {
  render(<Terminal />);
  const picker = screen.getByLabelText("Раскладка");
  const header = picker.closest("header");
  expect(header).toContainElement(screen.getByLabelText("Вид графика"));
  expect(header).toContainElement(screen.getByText(/Индикаторы/));
  expect(header).toContainElement(screen.getByTitle("Вся история"));
  expect(header).toContainElement(screen.getByRole("button", { name: "1h" }));
  expect(header).not.toHaveTextContent("%");
  expect(header?.querySelector("strong")).toBeNull();
  expect(
    screen
      .getByRole("group", { name: "Таймфреймы" })
      .querySelectorAll("button"),
  ).toHaveLength(13);
  expect(screen.queryByRole("separator")).toBeNull();
  fireEvent.click(picker);
  fireEvent.click(
    screen.getByRole("button", { name: "3 графика · Большой слева" }),
  );
  const rows = screen.getByRole("separator", { name: /Высота/ });
  expect(rows.style.gridColumn).toBe("2 / 3");
  expect(screen.getAllByRole("separator")).toHaveLength(2);
  fireEvent.click(screen.getByTitle("Развернуть окно 2"));
  expect(screen.queryByRole("separator")).toBeNull();
});
it("изменяет два соседних размера и ограничивает минимальную высоту", () => {
  expect(resizeTracks([300, 300, 300], 1, -120, 110)).toEqual([0.6, 1.4, 1]);
  expect(resizeTracks([200, 200], 1, 500, 110)).toEqual([1.45, 0.55]);
  expect(resizeTracks([200, 200], 1, -500, 110)).toEqual([0.55, 1.45]);
});
it("во всех схемах разделители не проходят через объединённые окна", () => {
  for (const layout of groups.flat()) {
    const cells = layout.id.split(" ");
    for (const axis of ["rows", "columns"] as const) {
      const handles = dividers(layout, axis);
      for (let i = 1; i < layout[axis]; i++) {
        for (
          let j = 0;
          j < (axis === "rows" ? layout.columns : layout.rows);
          j++
        ) {
          const edge =
            axis === "rows"
              ? cells[i][j] !== cells[i - 1][j]
              : cells[j][i] !== cells[j][i - 1];
          expect(
            handles.filter((h) => h.index === i && j >= h.start && j < h.end),
          ).toHaveLength(edge ? 1 : 0);
        }
      }
    }
  }
});

it("делает все рисунки и курсоры доступными из групп и запоминает избранное", async () => {
  const { kinds, cursors, names } = await import("../drawingTools");
  const { container, unmount } = render(<Terminal />);
  const items: string[] = [];
  for (const group of [
    "Курсоры",
    "Линии тренда",
    "Фибоначчи и Ганн",
    "Паттерны",
    "Прогнозирование",
    "Кисти",
    "Текст и заметки",
    "Значки и эмодзи",
  ]) {
    const button = screen.getByLabelText(group);
    fireEvent.click(button);
    for (const entry of container.querySelectorAll(
      ".ts-tool-entry .ts-tool-choice",
    )) {
      items.push(entry.textContent!.replace(/Alt [A-Z]$/, "").trim());
    }
    if (group === "Линии тренда")
      fireEvent.click(screen.getByLabelText("В избранное · Вилы Шифа"));
    fireEvent.click(button);
  }
  expect(items.sort()).toEqual(
    [...kinds, ...cursors]
      .filter((t) => t !== "Сигнал")
      .map((t) => names[t] ?? t)
      .sort(),
  );
  unmount();
  render(<Terminal />);
  expect(screen.getByLabelText("Избранное · Вилы Шифа")).toBeTruthy();
});

it("отслеживает пересечения во всех окнах и не затрагивает закрытые пары", async () => {
  const signal = { kind: "Сигнал", a: { price: 101, time: 60 } };
  const marks = Object.fromEntries(
    ["BTC", "ETH", "SOL"].map((name) => [
      "Binance Spot/" + name + "USDT",
      [signal],
    ]),
  );
  localStorage.setItem(
    key,
    JSON.stringify({
      ...initial,
      count: 2,
      sync: { ...initial.sync, instrument: false },
      instruments: [initial, { symbol: "ETHUSDT", venue: initial.venue }],
      marks,
    }),
  );
  const ui = render(<Terminal />);
  state.price = 102;
  ui.rerender(<Terminal />);
  await screen.findByText(/ETHUSDT пересёк 101/);
  expect(stored().marks).toEqual({
    "Binance Spot/BTCUSDT": [],
    "Binance Spot/ETHUSDT": [],
    "Binance Spot/SOLUSDT": [signal],
  });
});

it("показывает панель только после добавления первой звезды и скрывает после удаления последней", () => {
  render(<Terminal />);
  const palette = () =>
    screen.queryByRole("toolbar", { name: "Избранные инструменты" });
  expect(palette()).toBeNull();
  fireEvent.click(screen.getByLabelText("Линии тренда"));
  expect(screen.queryAllByLabelText(/^Убрать из избранного ·/)).toHaveLength(0);
  fireEvent.click(screen.getByLabelText("В избранное · Горизонтальная линия"));
  expect(palette()).toBeVisible();
  expect(stored().pins).toEqual(["Уровень"]);
  fireEvent.click(
    screen.getByLabelText("Убрать из избранного · Горизонтальная линия"),
  );
  expect(palette()).toBeNull();
  expect(stored().pins).toEqual([]);
});

it.each([
  [450, 110, 450],
  [720, 110, 650],
  [450, 752, 8],
])(
  "привязывает меню магнита к кнопке на высоте %i с учётом высоты меню %i",
  (top, height, expected) => {
    render(<Terminal />);
    const trigger = screen.getByLabelText("Режим магнита");
    const rect = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        return this === trigger
          ? new DOMRect(34, top, 10, 30)
          : new DOMRect(0, 0, 316, height);
      });
    vi.stubGlobal("innerHeight", 768);
    try {
      fireEvent.click(trigger);
      expect(screen.getByRole("dialog", { name: "Режим магнита" })).toHaveStyle(
        { left: "48px", top: expected + "px" },
      );
    } finally {
      rect.mockRestore();
      vi.unstubAllGlobals();
    }
  },
);

it.each(["denied", "granted"])(
  "показывает карточку поверх графика при разрешении браузера %s",
  async (permission) => {
    const native = vi.fn(function () {});
    vi.stubGlobal("Notification", Object.assign(native, { permission }));
    try {
      const ui = render(<Terminal />);
      fireEvent.click(screen.getByLabelText("Сигнал"));
      fireEvent.click(screen.getByText("Свеча"));
      expect(screen.getByText("Оповещение создано")).toBeVisible();
      expect(native).not.toHaveBeenCalled();
      state.price = 102;
      ui.rerender(<Terminal />);
      const popup = await screen.findByRole("alert");
      expect(popup).toHaveTextContent("Сработало оповещение");
      expect(popup).toHaveTextContent("BTCUSDT пересёк 101");
      expect(popup).toHaveTextContent("Binance Spot");
      expect(screen.queryByText("Оповещение создано")).toBeNull();
      expect(native).toHaveBeenCalledTimes(permission === "granted" ? 1 : 0);
      fireEvent.click(screen.getByLabelText("Закрыть уведомление"));
      expect(screen.queryByRole("alert")).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  },
);

function drawLevel() {
  fireEvent.keyDown(window, { altKey: true, code: "KeyH" });
  fireEvent.click(screen.getAllByText("Свеча")[0]);
}
const drawings = () => stored().marks["Binance Spot/BTCUSDT"];
const editButton = (title: string) => fireEvent.click(screen.getByTitle(title));
it("сохраняет стиль, цену и подпись уровня, отменяет черновик, применяет шаблон без изменения цены", () => {
  const ui = render(<Terminal />);
  drawLevel();
  expect(
    screen.getByRole("toolbar", {
      name: "Редактирование · Горизонтальная линия",
    }),
  ).toBeVisible();
  editButton("Толщина линии");
  fireEvent.click(screen.getByText("3px"));
  editButton("Стиль линии");
  fireEvent.click(screen.getByText("Штриховая"));
  editButton("Цвет рисунка");
  editButton("#ff9800");
  editButton("Цвет текста");
  editButton("#2962ff");
  editButton("Настройки рисунка");
  fireEvent.click(screen.getByText("Метка цены"));
  fireEvent.click(screen.getByRole("tab", { name: "Текст" }));
  fireEvent.change(screen.getByLabelText("Изменить подпись"), {
    target: { value: "Цель" },
  });
  fireEvent.click(screen.getByTitle("Курсив"));
  fireEvent.click(screen.getByRole("tab", { name: "Координаты" }));
  fireEvent.change(screen.getByLabelText("Цена"), {
    target: { value: "103.25" },
  });
  fireEvent.click(screen.getByText("Ок"));
  expect(drawings()[0]).toMatchObject({
    a: { price: 103.25 },
    text: "Цель",
    italic: true,
    color: "#ff9800",
    textColor: "#2962ff",
    width: 3,
    dash: "dashed",
    priceLabel: false,
  });
  editButton("Настройки рисунка");
  fireEvent.click(screen.getByText("Метка цены"));
  fireEvent.click(screen.getByText("Отмена"));
  expect(drawings()[0].priceLabel).toBe(false);
  editButton("Шаблоны рисунка");
  fireEvent.change(screen.getByLabelText("Имя шаблона рисунка"), {
    target: { value: "Важный" },
  });
  editButton("Сохранить шаблон");
  ui.unmount();
  render(<Terminal />);
  drawLevel();
  editButton("Шаблоны рисунка");
  fireEvent.click(screen.getByText("Важный"));
  expect(drawings()[1]).toMatchObject({
    a: { price: 101 },
    color: "#ff9800",
    width: 3,
    priceLabel: false,
  });
  expect(drawings()[1].text).toBeUndefined();
  expect(
    preferences.parse(stored()).marks["Binance Spot/BTCUSDT"][0].text,
  ).toBe("Цель");
});
it("меняет видимость и синхронизацию только выбранного объекта, возвращает скрытый через список", () => {
  render(<Terminal />);
  drawLevel();
  editButton("Ещё");
  fireEvent.click(screen.getByText("Не синхронизировать"));
  expect(drawings()[0].pane).toBe(0);
  editButton("Ещё");
  fireEvent.click(screen.getByText("Синхр. везде"));
  expect(drawings()[0].pane).toBeUndefined();
  expect(drawings()[0].layoutName).toBeUndefined();
  editButton("Ещё");
  fireEvent.click(screen.getByText("Видимость на интервалах"));
  fireEvent.click(screen.getByText("Только на текущем интервале"));
  expect(drawings()[0].visibleFrames).toEqual(["1h"]);
  editButton("Ещё");
  fireEvent.click(screen.getByText("Скрыть"));
  expect(screen.queryByTitle("Настройки рисунка")).toBeNull();
  editButton("Показать рисунок на этом интервале");
  expect(drawings()[0].hidden).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "4h" }));
  expect(screen.getByTitle("Изменить рисунок")).toBeDisabled();
  editButton("Показать рисунок на этом интервале");
  expect(drawings()[0].visibleFrames).toEqual(["1h", "4h"]);
});
it("клонирует, меняет порядок, копирует и вставляет только проверенные рисунки", () => {
  render(<Terminal />);
  drawLevel();
  editButton("Ещё");
  fireEvent.click(screen.getByText("Клонировать"));
  const [original, clone] = drawings();
  expect(clone.a.price).toBeGreaterThan(original.a.price);
  editButton("Ещё");
  fireEvent.click(screen.getByText("Порядок слоев"));
  fireEvent.click(screen.getByText("На задний план"));
  expect(drawings()).toEqual([clone, original]);
  fireEvent.keyDown(window, { metaKey: true, code: "KeyC" });
  fireEvent.paste(window, {
    clipboardData: {
      getData: () => 'TradeStats.Drawing:{"kind":"Уровень","width":22}',
    },
  });
  expect(drawings()).toHaveLength(2);
  fireEvent.paste(window, { clipboardData: { getData: () => "" } });
  expect(drawings()).toHaveLength(3);
  editButton("Отменить рисунок");
  expect(drawings()).toEqual([clone, original]);
});
it("создаёт отдельное ценовое оповещение из панели уровня", () => {
  render(<Terminal />);
  drawLevel();
  editButton("Добавить оповещение");
  expect(screen.getByLabelText("Пересечение цены")).toHaveValue(101);
  fireEvent.change(screen.getByLabelText("Пересечение цены"), {
    target: { value: 102 },
  });
  fireEvent.click(screen.getByText("Создать оповещение"));
  expect(drawings()).toMatchObject([
    { kind: "Уровень", a: { price: 101 } },
    { kind: "Сигнал", a: { price: 102 } },
  ]);
});
it("различает синхронизацию в одном сохранённом шаблоне и во всех шаблонах инструмента", () => {
  render(<Terminal />);
  drawLevel();
  editButton("Вид и шаблоны");
  function save(name: string) {
    fireEvent.change(screen.getByLabelText("Имя шаблона"), {
      target: { value: name },
    });
    fireEvent.click(screen.getByText("Сохранить"));
  }
  save("Дневной");
  expect(drawings()[0].layoutName).toBe("Дневной");
  drawLevel();
  editButton("Ещё");
  fireEvent.click(screen.getByText("Синхр. везде"));
  save("Часовой");
  expect(screen.getAllByTitle("Изменить рисунок")).toHaveLength(1);
  fireEvent.click(screen.getByText("Дневной"));
  expect(screen.getAllByTitle("Изменить рисунок")).toHaveLength(2);
  fireEvent.click(screen.getByText("Часовой"));
  editButton("Удалить шаблон Дневной");
  expect(screen.getAllByTitle("Изменить рисунок")).toHaveLength(2);
});
