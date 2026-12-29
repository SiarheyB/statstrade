import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import InstantTooltips from "../InstantTooltips";

describe("InstantTooltips", () => {
  it("uses the nearest title immediately, even for an icon in a disabled button", () => {
    render(<><InstantTooltips /><div title="Параметры">
      <button disabled title="Недоступно"><svg><path data-testid="icon" /></svg></button>
      <span title="">Без пояснения</span>
    </div></>);
    const icon = screen.getByTestId("icon");
    const button = screen.getByRole("button");
    fireEvent.pointerOver(icon);
    expect(screen.getByRole("tooltip")).toHaveTextContent("Недоступно");
    expect(button).toHaveAccessibleName("Недоступно");
    expect(button.title).toBe("");
    fireEvent.pointerOut(icon);
    expect(button.title).toBe("Недоступно");
    fireEvent.pointerOver(screen.getByText("Без пояснения"));
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("supports keyboard focus, Escape and existing descriptions without a delayed second popup", () => {
    render(<><InstantTooltips /><span id="prior">Справка</span>
      <button aria-describedby="prior" title="Первый">A</button>
      <button title="Второй">B</button>
    </>);
    const [a, b] = screen.getAllByRole("button");
    a.focus();
    expect(screen.getByRole("tooltip")).toHaveTextContent("Первый");
    expect(a).toHaveAccessibleDescription("Справка Первый");
    fireEvent.keyDown(a, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(a.title).toBe("");
    b.focus();
    expect(a).toHaveAttribute("aria-describedby", "prior");
    expect(a.title).toBe("Первый");
    expect(screen.getByRole("tooltip")).toHaveTextContent("Второй");
    b.blur();
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("handles changed titles and removed controls without waiting for another movement", async () => {
    const view = (title?: string) => <><InstantTooltips />{title && <button title={title}>A</button>}</>;
    const { rerender } = render(view("Скрыть"));
    const button = screen.getByRole("button");
    fireEvent.pointerOver(button);
    rerender(view("Показать"));
    await Promise.resolve();
    expect(screen.getByRole("tooltip")).toHaveTextContent("Показать");
    expect(button.title).toBe("");
    rerender(view());
    await Promise.resolve();
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(button.title).toBe("Показать");
  });

  it("does not restore an outdated title when an active hint is cleared", async () => {
    const view = (title: string) => <><InstantTooltips /><span title={title}>A</span></>;
    const { rerender } = render(view("Подсказка"));
    const label = screen.getByText("A");
    fireEvent.pointerOver(label);
    expect(screen.getByRole("tooltip")).toBeVisible();
    rerender(view(""));
    await Promise.resolve();
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.pointerOut(label);
    expect(label.title).toBe("");
  });

  it("stays inside the viewport when resized and clears on scroll and unmount", () => {
    const { unmount } = render(<><InstantTooltips /><button title="Подсказка">A</button></>);
    const button = screen.getByRole("button");
    const { innerHeight: h, innerWidth: w } = window;
    const anchor = vi.spyOn(button, "getBoundingClientRect").mockReturnValue(new DOMRect(w - 40, h - 40, 40, 40));
    const rect = vi.spyOn(HTMLDivElement.prototype, "getBoundingClientRect")
      .mockReturnValue(new DOMRect(0, 0, 250, 80));
    try {
      fireEvent.pointerOver(button);
      const tip = screen.getByRole("tooltip");
      expect(parseFloat(tip.style.left) + 250).toBeLessThan(w);
      expect(parseFloat(tip.style.top) + 80).toBeLessThan(h - 40);
      anchor.mockReturnValue(new DOMRect(0, 0, 40, 40));
      fireEvent.resize(window);
      expect(tip).toBeVisible();
      expect(parseFloat(tip.style.left)).toBeLessThan(40);
      expect(parseFloat(tip.style.top)).toBeGreaterThan(40);
      fireEvent.scroll(document);
      expect(screen.queryByRole("tooltip")).toBeNull();
      unmount();
      expect(button.title).toBe("Подсказка");
      expect(button).not.toHaveAttribute("aria-describedby");
    } finally {
      rect.mockRestore();
    }
  });

  it("ignores touch and dragging, and never parses the hint as HTML", () => {
    render(<><InstantTooltips /><button title="<b>Текст</b>">A</button></>);
    const button = screen.getByRole("button");
    fireEvent.pointerOver(button, {pointerType: "touch"});
    fireEvent.pointerOver(button, {pointerType: "mouse", buttons: 1});
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.pointerOver(button, {pointerType: "mouse"});
    const tip = screen.getByRole("tooltip");
    expect(tip).toHaveTextContent("<b>Текст</b>");
    expect(tip.children).toHaveLength(0);
  });

  it("uses the fullscreen chart as the host and releases a disabled hint after a prop change", async () => {
    const view = (title?: string) => <><InstantTooltips /><section data-testid="chart">
      <button title={title} disabled={!!title}>Z-score</button>
    </section></>;
    const { rerender } = render(view("Выберите 5m"));
    const chart = screen.getByTestId("chart");
    const prior = Object.getOwnPropertyDescriptor(document, "fullscreenElement");
    Object.defineProperty(document, "fullscreenElement", { configurable: true, value: chart });
    try {
      const button = screen.getByRole("button");
      fireEvent.pointerOver(button);
      expect(chart).toContainElement(screen.getByRole("tooltip"));
      rerender(view());
      await Promise.resolve();
      expect(button).not.toHaveAttribute("title");
      expect(screen.queryByRole("tooltip")).toBeNull();
    } finally {
      if (prior) Object.defineProperty(document, "fullscreenElement", prior);
      else Reflect.deleteProperty(document, "fullscreenElement");
    }
  });
});
