import { createRef } from "react";
import { act, render, screen, fireEvent } from "@testing-library/react";
import { it, expect, vi } from "vitest";
import { ChartRuler, type RulerHandle } from "../ChartRuler";

const plot = {
  width: 400, height: 300, left: 0, right: 380, top: 0, bottom: 280, min: 40, max: 42.8,
  x: (i: number) => 5 + i * 10,
  bars: Array.from({ length: 38 }, (_, i) => ({ t: i * 300_000, c: 41.25 })),
};
function setup() {
  const target = createRef<HTMLCanvasElement>();
  const onDown = vi.fn(), onClick = vi.fn();
  const view = (scale = 1) => (
    <div>
      <canvas ref={target} onPointerDown={onDown} onClick={onClick}/>
      <ChartRuler target={target} locale="ru" plot={{...plot, x: i => plot.x(i) * scale}} />
    </div>
  );
  const { rerender } = render(view());
  const chart = target.current!;
  vi.spyOn(chart, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 20, 400, 300));
  return { chart, onClick, onDown, zoom: () => rerender(view(.5)) };
}
const a = { pointerId: 1, button: 0, clientX: 25, clientY: 175, shiftKey: true };
const b = { ...a, clientX: 285, clientY: 116 };

it("measures a Shift drag without starting pan or pinning a candle, then reprojects and clears", () => {
  const { chart, onDown, onClick, zoom } = setup();
  fireEvent.pointerDown(chart, a);
  fireEvent.pointerMove(chart, b);
  expect(screen.getByText("Бары: 26, 2ч 10м")).toBeTruthy();
  fireEvent.pointerUp(chart, b);
  fireEvent.click(chart, b);
  expect(onDown).not.toHaveBeenCalled();
  expect(onClick).not.toHaveBeenCalled();
  expect(screen.getByText("0,59 (1,43%) 59")).toBeTruthy();
  zoom();
  expect(document.querySelector("rect")?.getAttribute("width")).toBe("130");
  fireEvent.keyDown(window, {key:"Escape"});
  expect(screen.queryByText(/Бары/)).toBeNull();
});

it("previews between clicks and dismisses without pinning a candle with the same click", () => {
  const { chart, onClick, onDown } = setup();
  fireEvent.pointerDown(chart, b);
  fireEvent.pointerUp(chart, b);
  fireEvent.click(chart, b);
  fireEvent.pointerMove(chart, a);
  expect(screen.getByText("Бары: -26, -2ч 10м")).toBeTruthy();
  fireEvent.pointerDown(chart, {...a, shiftKey:false});
  fireEvent.pointerUp(chart, a);
  fireEvent.pointerMove(chart, b);
  expect(screen.getByText(/-0,59/)).toBeTruthy();
  fireEvent.pointerDown(chart, {...a, shiftKey:false});
  fireEvent.pointerUp(chart, {...a, shiftKey:false});
  fireEvent.click(chart);
  expect(onClick).not.toHaveBeenCalled();
  expect(onDown).not.toHaveBeenCalled();
  expect(screen.queryByText(/Бары/)).toBeNull();
});

it("bounds the layer by the price pane, follows a canvas resize, and drops stale data", () => {
  const ref = createRef<RulerHandle>();
  const target = createRef<HTMLCanvasElement>();
  render(<div><canvas ref={target}/><ChartRuler ref={ref} target={target} locale="ru" /></div>);
  const chart = target.current!;
  vi.spyOn(chart, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 20, 400, 300));
  act(() => ref.current!.project({ ...plot, left: 10 }));
  fireEvent.pointerDown(chart, a);
  fireEvent.pointerUp(chart, b);
  expect(document.querySelector("svg")?.getAttribute("viewBox")).toBe("10 0 370 280");
  act(() => ref.current!.project({ ...plot, left: 40, top: 20 }));
  expect(document.querySelector("svg")?.getAttribute("viewBox")).toBe("40 20 340 260");
  act(() => ref.current!.project(null));
  expect(screen.queryByText(/Бары/)).toBeNull();
});

it("leaves normal interaction and price-axis drags alone and cancels interrupted gestures", () => {
  const { chart, onDown, onClick } = setup();
  fireEvent.pointerDown(chart, {...a, shiftKey:false});
  fireEvent.click(chart);
  fireEvent.pointerDown(chart, {...a, clientX: 405});
  expect(onDown).toHaveBeenCalledTimes(2);
  expect(onClick).toHaveBeenCalledOnce();
  expect(screen.queryByText(/Бары/)).toBeNull();
  fireEvent.pointerDown(chart, a);
  fireEvent.pointerCancel(chart, a);
  expect(screen.queryByText(/Бары/)).toBeNull();
});

it("also starts if Shift is pressed after the button, before dragging", () => {
  const { chart } = setup();
  fireEvent.pointerDown(chart, { ...a, shiftKey: false });
  fireEvent.pointerMove(chart, { ...b, buttons: 1 });
  fireEvent.pointerUp(chart, b);
  expect(screen.getByText("Бары: 26, 2ч 10м")).toBeTruthy();
  fireEvent.pointerDown(document.body);
  expect(screen.queryByText(/Бары/)).toBeNull();
});

it("does not convert a pan already in progress or a touch gesture to a ruler", () => {
  const { chart } = setup();
  fireEvent.pointerDown(chart, { ...a, shiftKey: false });
  fireEvent.pointerMove(chart, { ...b, buttons: 1, shiftKey: false });
  fireEvent.pointerMove(chart, { ...a, buttons: 1 });
  fireEvent.pointerUp(chart, b);
  fireEvent.pointerDown(chart, { ...a, pointerType: "touch" });
  expect(screen.queryByText(/Бары/)).toBeNull();
});
