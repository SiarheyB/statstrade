import { useEffect, useRef, useState, type RefObject } from "react";
import { AlarmClockPlus, Minus, Plus } from "lucide-react";
import { displayPrice, type Drawing } from "./market";

export type QuickAction = (
  kind: "Уровень" | "Сигнал",
  point: Drawing["a"],
) => void;
export type PriceTarget = Drawing["a"] & {
  y: number;
  x: number;
  precision: number;
};
export function PriceActions({
  target,
  add,
  symbol,
}: {
  target: RefObject<PriceTarget | null>;
  add: QuickAction;
  symbol: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [price, set] = useState<PriceTarget>();
  useEffect(() => {
    if (!price) return;
    const close = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) set(undefined);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        set(undefined);
      }
    };
    window.addEventListener("pointerdown", close, true);
    window.addEventListener("keydown", escape, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("pointerdown", close, true);
      window.removeEventListener("keydown", escape, true);
      window.removeEventListener("resize", close);
    };
  }, [price]);
  function choose(kind: "Уровень" | "Сигнал") {
    if (price) add(kind, { price: price.price, time: price.time });
    set(undefined);
  }
  return (
    <div ref={ref} className="ts-price-actions" data-open={!!price}>
      <button
        title="Действия по цене"
        aria-label="Действия по цене"
        aria-expanded={!!price}
        className="ts-price-plus"
        onClick={() => set(price ? undefined : (target.current ?? undefined))}
      >
        <Plus size={14} />
      </button>
      {price && (
        <div
          role="dialog"
          aria-label="Действия по цене"
          style={{
            top: "clamp(2px, " + (price.y + 12) + "px, 100% - 96px)",
            left:
              "clamp(2px, " +
              (price.x - 360) +
              "px, 100% - min(360px,100% - 4px))",
          }}
          className="ts-price-menu"
        >
          <button onClick={() => choose("Сигнал")}>
            <AlarmClockPlus size={17} />
            Добавить оповещение для {symbol} на{" "}
            {displayPrice(price.price, price.precision)}
          </button>
          <button onClick={() => choose("Уровень")}>
            <Minus size={17} />
            Горизонтальная линия на {displayPrice(price.price, price.precision)}
          </button>
        </div>
      )}
    </div>
  );
}
