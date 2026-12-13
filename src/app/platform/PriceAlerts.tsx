import { useCallback, useEffect, useRef, useState } from "react";
import { BellRing, BellPlus, X } from "lucide-react";

type Notice = {
  id: number;
  fired: boolean;
  venue: string;
  body: string;
  time: string;
};

function PriceNotice({
  item,
  dismiss,
}: {
  item: Notice;
  dismiss: (id: number) => void;
}) {
  const life = useRef<HTMLDivElement>(null);
  const duration = item.fired ? 45000 : 5000;
  const hover = useRef(false);
  useEffect(() => {
    let remaining = duration;
    let start = 0;
    let timer: number | undefined;
    function resume() {
      const paused = document.hidden || hover.current;
      if (life.current)
        life.current.style.animationPlayState = paused ? "paused" : "running";
      if (timer !== undefined) {
        window.clearTimeout(timer);
        remaining -= performance.now() - start;
        timer = undefined;
      }
      if (!paused) {
        start = performance.now();
        timer = window.setTimeout(() => dismiss(item.id), remaining);
      }
    }
    const node = life.current!.parentElement!;
    function enter() {
      hover.current = true;
      resume();
    }
    function leave() {
      hover.current = false;
      resume();
    }
    node.addEventListener("mouseenter", enter);
    node.addEventListener("mouseleave", leave);
    resume();
    document.addEventListener("visibilitychange", resume);
    return () => {
      node.removeEventListener("mouseenter", enter);
      node.removeEventListener("mouseleave", leave);
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [duration, item.id, dismiss]);
  const Icon = item.fired ? BellRing : BellPlus;
  return (
    <div
      className="ts-price-notice toast-in"
      data-fired={item.fired}
      role={item.fired ? "alert" : "status"}
    >
      <Icon size={23} aria-hidden />
      <div>
        <strong>
          {item.fired ? "Сработало оповещение" : "Оповещение создано"}
        </strong>
        <div>{item.body}</div>
        <small>
          {item.venue} · {item.time}
        </small>
      </div>
      <button aria-label="Закрыть уведомление" onClick={() => dismiss(item.id)}>
        <X size={16} />
      </button>
      <div
        className="toast-life"
        ref={life}
        style={{ animationDuration: duration + "ms" }}
      />
    </div>
  );
}

export function usePriceAlerts() {
  const [notices, setNotices] = useState<Notice[]>([]);
  const serial = useRef(0);
  const dismiss = useCallback(
    (id: number) => setNotices((old) => old.filter((item) => item.id !== id)),
    [],
  );
  function show(venue: string, body: string, fired: boolean) {
    const notice = {
      id: ++serial.current,
      venue,
      body,
      fired,
      time: new Date().toLocaleTimeString("ru-RU"),
    };
    setNotices((old) =>
      [...old.filter((item) => item.fired), notice].slice(-3),
    );
  }
  const popups = (
    <div
      className="ts-price-notices"
      role="region"
      aria-label="Ценовые оповещения"
    >
      {notices.map((item) => (
        <PriceNotice key={item.id} item={item} dismiss={dismiss} />
      ))}
    </div>
  );
  return { show, popups };
}
