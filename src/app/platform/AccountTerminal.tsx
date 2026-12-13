"use client";
import { useEffect, useRef, useState } from "react";
import Terminal from "./Terminal";
import type { Settings } from "./market";

const url = "/api/platform/settings";
export default function AccountTerminal({
  owner,
  revision,
  settings,
}: {
  owner: string;
  revision: number;
  settings: Settings;
}) {
  const version = useRef(revision);
  const pending = useRef<Settings | null>(null);
  const running = useRef(false);
  const blocked = useRef(false);
  const [error, setError] = useState("");
  const [expired, expire] = useState(false);
  const [busy, setBusy] = useState(false);
  function stop() {
    blocked.current = true;
    pending.current = null;
    expire(true);
  }
  useEffect(() => {
    let active = true;
    async function check() {
      if (document.hidden) return;
      try {
        const res = await fetch(url, { cache: "no-store" });
        if (
          active &&
          (res.status === 401 ||
            res.status === 403 ||
            (res.ok && (await res.json()).owner !== owner))
        )
          stop();
      } catch {
        /* Temporary connection loss does not change account ownership. */
      }
    }
    function warn(e: BeforeUnloadEvent) {
      if (running.current || pending.current) e.preventDefault();
    }
    const timer = setInterval(check, 30000);
    window.addEventListener("focus", check);
    window.addEventListener("pageshow", check);
    window.addEventListener("beforeunload", warn);
    document.addEventListener("visibilitychange", check);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener("focus", check);
      window.removeEventListener("pageshow", check);
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("visibilitychange", check);
    };
  }, [owner]);
  async function persist(next: Settings) {
    if (blocked.current) return;
    pending.current = next;
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      while (pending.current && !blocked.current) {
        const state: Settings = pending.current;
        const res = await fetch(url, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ owner, revision: version.current, state }),
        });
        if (res.status === 401 || res.status === 403) {
          stop();
          return;
        }
        if (res.status === 409) {
          blocked.current = true;
          setError(
            "Настройки изменились в другой вкладке. Обновите страницу для загрузки сохранённой версии.",
          );
          return;
        }
        if (!res.ok) throw Error();
        version.current = (await res.json()).revision;
        if (pending.current === state) pending.current = null;
      }
    } catch {
      setError(
        "Не удалось сохранить настройки графика. Проверьте соединение и размер рисунков.",
      );
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  if (expired)
    return (
      <a href="/platform">
        Доступ или сессия изменились. Проверить доступ заново
      </a>
    );
  return (
    <>
      {error && (
        <div role="alert" className="ts-save-error">
          {error}
          <button
            onClick={() =>
              blocked.current
                ? location.reload()
                : pending.current && void persist(pending.current)
            }
          >
            Загрузить заново / повторить
          </button>
        </div>
      )}
      <Terminal settings={settings} persist={persist} busy={busy} />
    </>
  );
}
