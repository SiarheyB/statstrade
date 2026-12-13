import { useEffect, useLayoutEffect, useRef, useState } from "react";
export function usePicker(width: number, placement: number | "side") {
  const side = placement === "side";
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number }>();
  function close() {
    setPosition(undefined);
    trigger.current?.focus({ preventScroll: true });
  }
  function open() {
    const box = trigger.current!.getBoundingClientRect();
    setPosition({
      left: Math.max(
        8,
        Math.min(
          side ? box.right + 4 : box.left,
          window.innerWidth - width - 8,
        ),
      ),
      top: side
        ? box.top
        : Math.max(
            8,
            Math.min(box.bottom + 6, window.innerHeight - placement - 8),
          ),
    });
  }
  useLayoutEffect(() => {
    const menu = panel.current;
    if (!side || !position || !menu) return;
    // Measure the actual menu before paint. Only shift up when it would clip.
    const bottomLimit =
      window.innerHeight - menu.getBoundingClientRect().height - 8;
    menu.style.top = Math.max(8, Math.min(position.top, bottomLimit)) + "px";
  }, [position, side]);
  useEffect(() => {
    if (!position) return;
    panel.current
      ?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')
      ?.focus();
    function outside(e: Event) {
      const node = e.target as Node;
      if (!panel.current?.contains(node) && !trigger.current?.contains(node))
        setPosition(undefined);
    }
    function resize() {
      setPosition(undefined);
    }
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.stopPropagation();
        close();
      }
    }
    window.addEventListener("resize", resize);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape, true);
    return () => {
      window.removeEventListener("resize", resize);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape, true);
    };
  }, [position]);
  return { trigger, panel, position, open, close };
}
