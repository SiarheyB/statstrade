"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";

// Браузерный маячок посещаемости. Основной счёт идёт на сервере (middleware),
// этот компонент добавляет к нему то, чего в заголовках запроса нет:
//  • факт «JS исполнился» → визит помечается как человеческий надёжно;
//  • переходы, отданные App Router из клиентского кэша без запроса к серверу;
//  • разрешение экрана и document.referrer.
// Дубли серверного события отсекаются на приёме (одинаковый путь в одном
// визите за 5 секунд считается одним просмотром).
const PAUSE_KEY = "ts_beacon_resume";

export default function TrafficBeacon() {
  const pathname = usePathname();
  const sentPath = useRef<string | null>(null);

  useEffect(() => {
    if (!pathname || sentPath.current === pathname) return;
    try {
      if (Number(sessionStorage.getItem(PAUSE_KEY)) > Date.now()) return;
    } catch { /* Хранилище может быть отключено. */ }
    sentPath.current = pathname;
    const body = JSON.stringify({
      path: pathname,
      referrer: document.referrer || null,
      screen: `${window.screen.width}x${window.screen.height}`,
    });
    // keepalive — чтобы запрос дожил, если человек сразу уходит со страницы.
    fetch("/api/analytics/beacon", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
      keepalive: true,
    }).then((response) => {
      // Не повторяем запрос и не отправляем новые маячки до конца окна.
      if (response.status !== 429) return;
      const seconds = Number(response.headers.get("Retry-After")) || 60;
      sessionStorage.setItem(PAUSE_KEY, String(Date.now() + seconds * 1000));
    }).catch(() => {
      // блокировщик или офлайн — статистика всё равно посчитана на сервере
    });
  }, [pathname]);

  return null;
}
