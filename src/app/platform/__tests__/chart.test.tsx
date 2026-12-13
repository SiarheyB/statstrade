import { act, fireEvent, render, screen } from "@testing-library/react";
import { it, expect, vi } from "vitest";
import {
  syncDefaults,
  defaultAppearance,
  history,
  styles,
  studies,
  type Drawing,
} from "../market";
import PriceChart from "../PriceChart";

const charts = vi.hoisted(() => vi.fn());
vi.mock("lightweight-charts", () => ({
  createChart: charts,
  CrosshairMode: { Normal: 0, Magnet: 1 },
  CandlestickSeries: "price",
  BarSeries: "bar",
  BaselineSeries: "baseline",
  LineType: { WithSteps: 1, Simple: 0 },
  AreaSeries: "area",
  HistogramSeries: "vol",
  LineSeries: "line",
  ColorType: { Solid: "solid" },
  LineStyle: { Dashed: 2 },
}));
function fakeChart() {
  let disposed = false;
  const remove = vi.fn(() => {
    if (disposed) throw Error("disposed");
  });
  const series = {
    attachPrimitive: vi.fn(),
    detachPrimitive: vi.fn(),
    setData: vi.fn(),
    update: vi.fn(),
    applyOptions: vi.fn(),
    coordinateToPrice: (n: number) => 200 - n,
    priceToCoordinate: (n: number) => 200 - n,
    priceScale: () => ({ applyOptions: vi.fn() }),
    createPriceLine: vi.fn(),
    removePriceLine: remove,
  };
  const scale = {
    height: () => 24,
    timeToCoordinate: (time: number) => time / 60,
    coordinateToTime: (x: number): number | null => x * 60,
    setVisibleLogicalRange: vi.fn(),
    timeToIndex: (time: number) => time / 60 - 1,
    getVisibleLogicalRange: () => ({ from: 2, to: 12 }),
    setVisibleRange: vi.fn(),
    getVisibleRange: vi.fn(() => ({ from: 60, to: 720 })),
    subscribeVisibleTimeRangeChange: vi.fn(),
    unsubscribeVisibleTimeRangeChange: vi.fn(),
    fitContent: vi.fn(),
  };
  return {
    series,
    scale,
    addSeries: vi.fn(() => series),
    removeSeries: remove,
    panes: () => [{ setStretchFactor: vi.fn() }],
    timeScale: () => scale,
    paneSize: () => ({ width: 200, height: 150 }),
    subscribeCrosshairMove: vi.fn(),
    setCrosshairPosition: vi.fn(),
    clearCrosshairPosition: vi.fn(),
    takeScreenshot: () => ({ toDataURL: () => "data:image/png;base64,AA==" }),
    remove: vi.fn(() => {
      disposed = true;
    }),
  };
}
const bars = history(
  Array.from({ length: 60 }, (_, i) => [
    60000 * (i + 1),
    100 + i,
    102 + i,
    99 + i,
    101 + i,
    3,
  ]),
);
const a = { price: 100, time: 60 },
  b = { price: 90, time: 120 };
const marks: Drawing[] = [
  { kind: "Тренд", a, b },
  { kind: "Лонг", a, b },
  { kind: "Сигнал", a },
];
const props = {
  bars,
  cursor: new EventTarget(),
  marks,
  risk: 50,
  reset: 0,
  title: "BTC",
  pick: vi.fn(),
  light: false,
  indicators: [...studies],
};
it("updates the last candle, removes drawings, and disposes a chart only once on theme change", () => {
  const first = fakeChart(),
    second = fakeChart();
  charts.mockReturnValueOnce(first).mockReturnValueOnce(second);
  const ui = render(<PriceChart {...props} />);
  expect(first.series.createPriceLine).toHaveBeenCalledTimes(4);
  expect(first.series.setData).toHaveBeenCalledWith(bars);
  const surface = ui.container.querySelector(".ts-chart")!;
  function point(type: string, x: number, y: number) {
    const event = new MouseEvent(type, {
      bubbles: true,
      clientX: x,
      clientY: y,
    });
    Object.defineProperty(event, "isPrimary", { value: true });
    fireEvent(surface, event);
  }
  point("pointerdown", 1, 100);
  point("pointerup", 1, 100);
  point("pointerdown", 2, 110);
  point("pointerup", 2, 110);
  point("pointerdown", 3, 100);
  point("pointerup", 30, 90);
  point("pointerdown", 10, 170);
  point("pointerup", 10, 170);
  expect(props.pick).toHaveBeenCalledTimes(2);
  expect(props.pick).toHaveBeenNthCalledWith(1, a);
  expect(props.pick).toHaveBeenNthCalledWith(2, { time: 120, price: 90 });
  const changed = [...bars.slice(0, -1), { ...bars.at(-1)!, close: 159 }];
  ui.rerender(<PriceChart {...props} bars={changed} reset={1} />);
  expect(first.series.update).toHaveBeenCalledWith(changed.at(-1));
  expect(first.scale.fitContent).toHaveBeenCalledOnce();
  ui.rerender(<PriceChart {...props} light />);
  expect(first.remove).toHaveBeenCalledOnce();
  ui.rerender(<PriceChart {...props} light marks={[]} />);
  expect(second.removeSeries).toHaveBeenCalledTimes(4);
  expect(second.series.detachPrimitive).toHaveBeenCalledOnce();
  const click = vi
    .spyOn(HTMLAnchorElement.prototype, "click")
    .mockImplementation(() => {});
  try {
    fireEvent.click(screen.getByTitle("Сохранить PNG BTC"));
    expect(click).toHaveBeenCalledOnce();
  } finally {
    click.mockRestore();
  }
  ui.unmount();
  expect(second.remove).toHaveBeenCalledOnce();
});
it("tracks the pointer between candles and shares its price without feedback", () => {
  const first = fakeChart(),
    second = fakeChart();
  charts.mockReturnValueOnce(first).mockReturnValueOnce(second);
  const ui = render(
    <>
      <PriceChart {...props} />
      <PriceChart {...props} title="other" />
    </>,
  );
  act(() =>
    first.subscribeCrosshairMove.mock.calls[0][0]({
      time: 125,
      point: { x: 1.75, y: 41 },
      paneIndex: 0,
      sourceEvent: {},
    }),
  );
  expect(second.setCrosshairPosition).toHaveBeenCalledWith(
    159,
    120,
    second.series,
  );
  expect(charts.mock.calls.at(-1)![1].crosshair).toMatchObject({
    mode: 0,
    vertLine: { visible: false },
  });
  const surfaces = ui.container.querySelectorAll<HTMLElement>(".ts-chart");
  expect(surfaces[0].style.getPropertyValue("--cursor-x")).toBe("1.75px");
  expect(surfaces[1].style.getPropertyValue("--cursor-x")).toBe("2px");
  act(() =>
    first.subscribeCrosshairMove.mock.calls[0][0]({
      time: 125,
      point: { x: 2.25, y: 50 },
      paneIndex: 0,
      sourceEvent: {},
    }),
  );
  expect(second.setCrosshairPosition).toHaveBeenLastCalledWith(
    150,
    120,
    second.series,
  );
  expect(surfaces[0].style.getPropertyValue("--cursor-x")).toBe("2.25px");
  expect(first.setCrosshairPosition).not.toHaveBeenCalled();
  fireEvent.pointerLeave(ui.container.querySelector(".ts-chart")!);
  expect(second.clearCrosshairPosition).toHaveBeenCalled();
  for (const node of surfaces)
    expect(node.style.getPropertyValue("--cursor-x")).toBe("");
});
it("renders retracements and range endpoints without position targets", () => {
  const chart = fakeChart();
  charts.mockReturnValueOnce(chart);
  const start = { time: 60, price: 200 },
    end = { time: 120, price: 100 };
  render(
    <PriceChart
      {...props}
      marks={[
        { kind: "Фибоначчи", a: start, b: end },
        { kind: "Диапазон", a: end, b: start },
      ]}
    />,
  );
  expect(chart.series.createPriceLine).toHaveBeenCalledTimes(9);
  expect(chart.series.createPriceLine).toHaveBeenCalledWith(
    expect.objectContaining({ price: 161.8, title: "61.8%" }),
  );
});
it.each(styles)("plots %s on an inverted log scale", (style) => {
  const chart = fakeChart();
  charts.mockReturnValueOnce(chart);
  const ui = render(
    <PriceChart
      {...props}
      style={style}
      inverted
      scale="Логарифм"
      indicators={[]}
      marks={[]}
    />,
  );
  expect(charts.mock.calls.at(-1)![1].rightPriceScale).toMatchObject({
    invertScale: true,
    mode: 1,
  });
  const data = chart.series.setData.mock.calls[0][0];
  expect(data.length).toBe(bars.length);
  const b = bars[0];
  if (style === "Хейкен Аши")
    expect(data[0].close).toBe((b.open + b.high + b.low + b.close) / 4);
  else if (
    [
      "Линия",
      "Линия с точками",
      "Ступенчатая линия",
      "Столбцы",
      "Базовая линия",
      "Область",
    ].includes(style)
  )
    expect(data[0]).toMatchObject({ time: b.time, value: b.close });
  else expect(data[0]).toEqual(b);
  ui.unmount();
});
it("связывает время и диапазон независимо от перекрестия", () => {
  const a = fakeChart(),
    b = fakeChart();
  charts.mockReturnValueOnce(a).mockReturnValueOnce(b);
  const sync = { ...syncDefaults, time: true, range: true };
  const cursor = new EventTarget();
  const main = render(
    <PriceChart
      {...props}
      cursor={cursor}
      marks={[]}
      active
      editing
      sync={sync}
    />,
  );
  b.scale.getVisibleRange.mockReturnValue({ from: 120, to: 900 });
  render(<PriceChart {...props} cursor={cursor} active={false} sync={sync} />);
  expect(b.scale.setVisibleRange).toHaveBeenCalledWith({ from: 60, to: 720 });
  a.scale.getVisibleRange.mockReturnValue({ from: 120, to: 4200 });
  a.scale.subscribeVisibleTimeRangeChange.mock.calls[0][0]();
  expect(b.scale.setVisibleRange).toHaveBeenLastCalledWith({
    from: 120,
    to: 3600,
  });
  const surface = main.container.querySelector(".ts-chart")!;
  for (const type of ["pointerdown", "pointerup"]) {
    const event = new MouseEvent(type, {
      bubbles: true,
      clientX: 21,
      clientY: 100,
    });
    Object.defineProperty(event, "isPrimary", { value: true });
    fireEvent(surface, event);
  }
  expect(b.scale.setVisibleLogicalRange).toHaveBeenLastCalledWith({
    from: 15,
    to: 25,
  });
  act(() =>
    a.subscribeCrosshairMove.mock.calls[0][0]({
      time: 120,
      point: { x: 2, y: 100 },
      paneIndex: 0,
      sourceEvent: {},
    }),
  );
  expect(b.setCrosshairPosition).not.toHaveBeenCalled();
});
it("показывает цены и объём свечи под курсором и возвращает последнюю при уходе", () => {
  const chart = fakeChart();
  charts.mockReturnValueOnce(chart);
  const ui = render(
    <PriceChart
      {...props}
      bars={[{ ...bars[0], volume: 42 }, ...bars.slice(1)]}
    />,
  );
  const legend = ui.container.querySelector(".ts-ohlc")!;
  expect(legend).toHaveTextContent("C 160");
  act(() =>
    chart.subscribeCrosshairMove.mock.calls[0][0]({
      time: 60,
      point: { x: 1, y: 30 },
      sourceEvent: {},
      paneIndex: 0,
    }),
  );
  expect(Array.from(legend.children, (el) => el.textContent)).toEqual([
    "O 100",
    "H 102",
    "L 99",
    "C 101",
    "Объём 42",
  ]);
  fireEvent.pointerLeave(ui.container.querySelector(".ts-chart")!);
  expect(legend).toHaveTextContent("C 160");
  expect(legend).toHaveTextContent("Объём 3");
});
it("сохраняет масштаб и позицию по времени при смене вида графика", () => {
  const first = fakeChart(),
    second = fakeChart();
  charts.mockReturnValueOnce(first).mockReturnValueOnce(second);
  const ui = render(<PriceChart {...props} />);
  ui.rerender(<PriceChart {...props} style="Линия с точками" />);
  expect(second.scale.setVisibleLogicalRange).toHaveBeenLastCalledWith({
    from: 2,
    to: 12,
  });
  expect(second.addSeries).toHaveBeenCalledWith(
    "line",
    expect.objectContaining({ pointMarkersVisible: true }),
  );
});
it("применяет цвет по прошлому закрытию, вид баров, точность и пояс без сдвига данных", () => {
  const chart = fakeChart();
  charts.mockReturnValueOnce(chart);
  const appearance = {
    ...defaultAppearance,
    thin: false,
    hideOpen: true,
    previousClose: true,
    up: "#112233",
    down: "#998877",
    precision: 3,
    offset: 3,
    volume: false,
    vertical: false,
    priceLine: false,
  };
  const data = [bars[0], { ...bars[1], open: 105, close: 102, high: 106 }];
  const ui = render(
    <PriceChart {...props} style="Бары" appearance={appearance} bars={data} />,
  );
  expect(chart.addSeries).toHaveBeenCalledWith(
    "bar",
    expect.objectContaining({
      thinBars: false,
      openVisible: false,
      upColor: "#112233",
      downColor: "#998877",
    }),
  );
  expect(chart.series.setData.mock.calls[0][0][1]).toMatchObject({
    ...data[1],
    color: "#112233",
  });
  expect(chart.series.applyOptions).toHaveBeenCalledWith(
    expect.objectContaining({
      priceLineVisible: false,
      priceFormat: expect.objectContaining({ precision: 3 }),
    }),
  );
  const options = charts.mock.calls.at(-1)![1];
  expect(options.grid.vertLines.visible).toBe(false);
  expect(options.timeScale.tickMarkFormatter(60, 3)).toBe("03:01");
  expect(options.localization.timeFormatter(60)).toContain("03:01");
  expect(screen.getByText("C 102.000")).toBeVisible();
  expect(screen.queryByText(/Объём/)).toBeNull();
  ui.rerender(
    <PriceChart
      {...props}
      style="Бары"
      appearance={appearance}
      bars={[data[0], { ...data[1], close: 100 }]}
    />,
  );
  expect(chart.series.update).toHaveBeenCalledWith(
    expect.objectContaining({ color: "#998877" }),
  );
});

it.each([
  ["Добавить оповещение", "Сигнал"],
  ["Горизонтальная линия", "Уровень"],
])("фиксирует цену в меню + для действия %s", (title, kind) => {
  const quick = vi.fn();
  charts.mockReturnValueOnce(fakeChart());
  const ui = render(<PriceChart {...props} quick={quick} />);
  const surface = ui.container.querySelector(".ts-chart")!;
  const move = (y: number) =>
    fireEvent(
      surface,
      new MouseEvent("pointermove", { bubbles: true, clientX: 5, clientY: y }),
    );
  move(73);
  fireEvent.click(screen.getByLabelText("Действия по цене"));
  move(10);
  fireEvent.click(screen.getByText(new RegExp(title)));
  expect(quick).toHaveBeenCalledWith(kind, { time: 300, price: 127 });
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("ведёт плюс по шкале цены и поверх самой кнопки, сохраняя цену открытого меню", () => {
  const quick = vi.fn();
  const chart = fakeChart();
  charts.mockReturnValueOnce(chart);
  const ui = render(<PriceChart {...props} quick={quick} />);
  const surface = ui.container.querySelector(".ts-chart")!;
  vi.spyOn(surface, "getBoundingClientRect").mockReturnValue(
    new DOMRect(30, 40, 265, 180),
  );
  const plus = screen.getByLabelText("Действия по цене");
  const move = (node: Element, x: number, y: number) =>
    fireEvent(
      node,
      new MouseEvent("pointermove", {
        bubbles: true,
        clientX: x + 30,
        clientY: y + 40,
      }),
    );
  const y = () => surface.parentElement!.style.getPropertyValue("--plus-y");
  move(surface, 110, 24);
  expect(y()).toBe("24px");
  move(surface, 230, 108);
  expect(y()).toBe("108px");
  move(plus, 190, 103);
  expect(y()).toBe("103px");
  move(surface, 225, 155);
  expect(y()).toBe("");
  move(surface, 235, 95);
  fireEvent.click(plus);
  move(surface, 230, 30);
  expect(y()).toBe("95px");
  fireEvent.click(screen.getByText(/Горизонтальная линия/));
  expect(quick).toHaveBeenCalledWith("Уровень", {
    price: 105,
    time: bars.at(-1)!.time,
  });
  move(surface, 230, 37);
  expect(y()).toBe("37px");
  fireEvent.pointerLeave(surface.parentElement!);
  expect(y()).toBe("");
});

function pointAt(
  surface: Element,
  x: number,
  y: number,
  type = "pointermove",
  keys: MouseEventInit = {},
) {
  const event = new MouseEvent(type, {
    bubbles: true,
    clientX: x,
    clientY: y,
    ...keys,
  });
  Object.defineProperty(event, "isPrimary", { value: true });
  fireEvent(surface, event);
}

it("сильный магнит ведёт перекрестие, соседний график, плюс и уровень в одну точку до клика", () => {
  const chart = fakeChart(),
    linked = fakeChart(),
    pick = vi.fn();
  const cursor = new EventTarget();
  charts.mockReturnValueOnce(chart).mockReturnValueOnce(linked);
  const ui = render(
    <>
      <section>
        <PriceChart
          {...props}
          cursor={cursor}
          magnet
          tool="Уровень"
          pick={pick}
        />
      </section>
      <section>
        <PriceChart {...props} cursor={cursor} />
      </section>
    </>,
  );
  const el = ui.container.querySelector<HTMLElement>(".ts-chart")!;
  pointAt(el, 2.25, 30);
  expect(el).toHaveAttribute("data-snapped");
  expect(el.style.getPropertyValue("--cursor-x")).toBe("2px");
  expect(el.parentElement!.style.getPropertyValue("--plus-y")).toBe("97px");
  expect(chart.setCrosshairPosition).toHaveBeenLastCalledWith(
    103,
    120,
    chart.series,
  );
  act(() =>
    chart.subscribeCrosshairMove.mock.calls[0][0]({
      sourceEvent: {},
      paneIndex: 0,
      point: { x: 2.25, y: 30 },
      time: 120,
    }),
  );
  expect(chart.setCrosshairPosition).toHaveBeenLastCalledWith(
    103,
    120,
    chart.series,
  );
  expect(linked.setCrosshairPosition).toHaveBeenCalledTimes(1);
  expect(linked.setCrosshairPosition).toHaveBeenCalledWith(
    103,
    120,
    linked.series,
  );
  expect(pick).not.toHaveBeenCalled();
  for (const type of ["pointerdown", "pointerup"]) pointAt(el, 2.25, 30, type);
  expect(pick).toHaveBeenCalledWith({ time: 120, price: 103 });
  fireEvent.pointerLeave(el);
  expect(el).not.toHaveAttribute("data-snapped");
});

it("слабый магнит срабатывает до 12 px, освобождает курсор вне бара и при выходе из рисования", () => {
  const chart = fakeChart();
  charts.mockReturnValueOnce(chart);
  const ui = render(<PriceChart {...props} tool="Уровень" magnet weakMagnet />);
  const el = ui.container.querySelector(".ts-chart")!;
  pointAt(el, 2, 85);
  expect(el).toHaveAttribute("data-snapped");
  pointAt(el, 2, 84);
  expect(el).not.toHaveAttribute("data-snapped");
  expect(chart.setCrosshairPosition).toHaveBeenLastCalledWith(
    116,
    120,
    chart.series,
  );
  pointAt(el, 2, 111);
  expect(chart.setCrosshairPosition).toHaveBeenLastCalledWith(
    100,
    120,
    chart.series,
  );
  pointAt(el, 2, 151);
  expect(el).not.toHaveAttribute("data-snapped");
  pointAt(el, 2, 111);
  ui.rerender(<PriceChart {...props} tool="Курсор" magnet />);
  expect(el).not.toHaveAttribute("data-snapped");
  pointAt(el, 2, 96);
  expect(el).not.toHaveAttribute("data-snapped");
});

it.each([
  ["Control", "ctrlKey"],
  ["Meta", "metaKey"],
])("временно меняет режим по %s без движения мыши", (key, modifier) => {
  const chart = fakeChart(),
    pick = vi.fn();
  charts.mockReturnValueOnce(chart);
  const ui = render(<PriceChart {...props} tool="Тренд" pick={pick} />);
  const el = ui.container.querySelector(".ts-chart")!;
  pointAt(el, 1, 135);
  expect(el).not.toHaveAttribute("data-snapped");
  fireEvent.keyDown(window, { key, [modifier]: true });
  expect(el).toHaveAttribute("data-snapped");
  expect(chart.setCrosshairPosition).toHaveBeenLastCalledWith(
    99,
    60,
    chart.series,
  );
  fireEvent.keyUp(window, { key });
  expect(el).not.toHaveAttribute("data-snapped");
  ui.rerender(<PriceChart {...props} tool="Тренд" magnet pick={pick} />);
  expect(el).toHaveAttribute("data-snapped");
  fireEvent.keyDown(window, { key, [modifier]: true });
  expect(el).not.toHaveAttribute("data-snapped");
  for (const type of ["pointerdown", "pointerup"])
    pointAt(el, 1, 135, type, { [modifier]: true });
  expect(pick).toHaveBeenCalledWith({ price: 65, time: 60 });
});

it("притягивается к включённой SMA на основной шкале и учитывает обновления баров", () => {
  const chart = fakeChart();
  charts.mockReturnValueOnce(chart);
  const indicators: typeof props.indicators = ["SMA 50", "Объём", "RSI 14"];
  const options = {
    ...props,
    tool: "Уровень" as const,
    magnet: true,
    indicators,
  };
  const ui = render(<PriceChart {...options} />);
  const el = ui.container.querySelector(".ts-chart")!;
  pointAt(el, 60, 65);
  expect(chart.setCrosshairPosition).toHaveBeenLastCalledWith(
    158,
    3600,
    chart.series,
  );
  ui.rerender(<PriceChart {...options} snapStudies />);
  expect(chart.setCrosshairPosition).toHaveBeenLastCalledWith(
    135.5,
    3600,
    chart.series,
  );
  ui.rerender(
    <PriceChart
      {...options}
      snapStudies
      bars={[...bars.slice(0, -1), { ...bars[59], close: 161 }]}
    />,
  );
  expect(chart.setCrosshairPosition).toHaveBeenLastCalledWith(
    135.52,
    3600,
    chart.series,
  );
});

it("при переносе за линию ставит уровень на цену бара без сдвига от места захвата", () => {
  const chart = fakeChart(),
    edit = vi.fn();
  charts.mockReturnValueOnce(chart);
  const mark: Drawing = { kind: "Уровень", a };
  const ui = render(
    <PriceChart {...props} marks={[mark]} magnet editing edit={edit} />,
  );
  const el = ui.container.querySelector(".ts-chart")!;
  pointAt(el, 20, 104, "pointerdown");
  pointAt(el, 30, 40);
  expect(el).toHaveAttribute("data-snapped");
  expect(chart.setCrosshairPosition).toHaveBeenLastCalledWith(
    131,
    1800,
    chart.series,
  );
  pointAt(el, 30, 40, "pointerup");
  expect(edit).toHaveBeenCalledWith(
    mark,
    expect.objectContaining({ a: { price: 131, time: 1800 } }),
  );
  expect(el).not.toHaveAttribute("data-snapped");
});

it("использует отображаемую свечу Хейкен Аши, оставляет шкалу и пустое место без привязки", () => {
  const chart = fakeChart();
  charts.mockReturnValueOnce(chart);
  const ui = render(
    <PriceChart {...props} tool="Уровень" magnet style="Хейкен Аши" />,
  );
  const el = ui.container.querySelector(".ts-chart")!;
  vi.spyOn(el, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 265, 180),
  );
  pointAt(el, 1, 100);
  expect(chart.setCrosshairPosition).toHaveBeenLastCalledWith(
    100.5,
    60,
    chart.series,
  );
  pointAt(el, 230, 30);
  expect(el).not.toHaveAttribute("data-snapped");
  expect(el.parentElement!.style.getPropertyValue("--plus-y")).toBe("30px");
  vi.spyOn(chart.scale, "coordinateToTime").mockReturnValue(null);
  pointAt(el, 190, 20);
  expect(el).not.toHaveAttribute("data-snapped");
  expect(el.parentElement!.style.getPropertyValue("--plus-y")).toBe("20px");
});

it("после появления панели редактирования возвращает плюс и перекрестие к неподвижной мыши", () => {
  let resize!: () => void;
  const disconnect = vi.fn();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resize = callback;
      }
      observe() {}
      disconnect = disconnect;
    },
  );
  try {
    const chart = fakeChart();
    charts.mockReturnValueOnce(chart);
    const ui = render(
      <PriceChart {...props} magnet editing marks={[{ kind: "Уровень", a }]} />,
    );
    const el = ui.container.querySelector(".ts-chart")!;
    pointAt(el, 20, 104, "pointerdown");
    pointAt(el, 30, 70);
    expect(el).toHaveAttribute("data-snapped");
    pointAt(el, 30, 70, "pointerup");
    vi.spyOn(el, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 41, 265, 180),
    );
    act(() => resize());
    expect(el).not.toHaveAttribute("data-snapped");
    expect(el.parentElement!.style.getPropertyValue("--plus-y")).toBe("29px");
    expect(chart.setCrosshairPosition).toHaveBeenLastCalledWith(
      171,
      1800,
      chart.series,
    );
    ui.unmount();
    expect(disconnect).toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("открывает свойства двойным нажатием, клонирует с Cmd и меняет подпись на шкале", () => {
  const chart = fakeChart(),
    edit = vi.fn(),
    configureDrawing = vi.fn();
  const mark: Drawing = {
    kind: "Уровень",
    a,
    color: "#123456",
    priceLabel: false,
  };
  charts.mockReturnValueOnce(chart);
  const ui = render(
    <PriceChart
      {...props}
      editing
      marks={[mark]}
      edit={edit}
      configureDrawing={configureDrawing}
    />,
  );
  const el = ui.container.querySelector(".ts-chart")!;
  fireEvent.doubleClick(el, { clientX: 20, clientY: 100 });
  expect(configureDrawing).toHaveBeenCalledWith(mark);
  pointAt(el, 20, 100, "pointerdown", { metaKey: true });
  pointAt(el, 30, 70, "pointermove", { metaKey: true });
  pointAt(el, 30, 70, "pointerup", { metaKey: true });
  expect(edit).toHaveBeenCalledWith(
    mark,
    expect.objectContaining({ a: { price: 130, time: 1800 } }),
    true,
  );
  expect(chart.series.createPriceLine).toHaveBeenCalledWith(
    expect.objectContaining({
      axisLabelVisible: false,
      lineVisible: false,
      color: "#123456",
    }),
  );
});
