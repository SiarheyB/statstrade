"use client";

import { useEffect, useState } from "react";
import { useSearchParams, useRouter, usePathname } from "next/navigation";
import { useI18n } from "./i18n/provider";

type Status = { configured: boolean; connected: boolean; email: string | null };

export function useCloudStatus(provider: "google-drive" | "yandex-disk") {
  const { t } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const key = provider === "google-drive" ? "gdrive" : "ydisk";
  const callback = params.get(key);
  const endpoint = "/api/integrations/" + provider;
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(() => callback === "error");

  // OAuth returns in a new document. Read the result before cleaning the URL.
  useEffect(() => {
    if (!callback) return;
    const rest = new URLSearchParams(params.toString());
    rest.delete(key);
    router.replace(pathname + (rest.size ? "?" + rest : ""), { scroll: false });
  }, [callback, key, params, pathname, router]);

  useEffect(() => {
    const controller = new AbortController();
    fetch(endpoint, { signal: controller.signal })
      .then(res => {
        if (!res.ok) throw new Error("Status unavailable");
        return res.json();
      })
      .then(data => { if (!controller.signal.aborted) setStatus(data); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [endpoint]);

  async function disconnect() {
    setBusy(true);
    setFailed(false);
    try {
      const res = await fetch(endpoint, { method: "DELETE" });
      if (res.ok) setStatus(s => s ? { ...s, connected: false, email: null } : s);
      else setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return { status, busy, disconnect, error: failed ? t("trades.image.connectError") : null };
}
