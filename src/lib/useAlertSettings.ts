"use client";

import { useMemo, useSyncExternalStore } from "react";
import {
  ALERT_SETTINGS_EVENT, ALERT_SETTINGS_KEY, DEFAULT_ALERT_SETTINGS,
  normalizeAlertSettings, readAlertSnapshot,
} from "./econcalAlerts";

// A string snapshot stays equal across reads. Returning a newly parsed object
// from getSnapshot would trigger a render even when the settings never changed.
function subscribe(notify: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === ALERT_SETTINGS_KEY || event.key === null) notify();
  };
  window.addEventListener(ALERT_SETTINGS_EVENT, notify);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(ALERT_SETTINGS_EVENT, notify);
    window.removeEventListener("storage", onStorage);
  };
}

export function useAlertSettings() {
  const raw = useSyncExternalStore(subscribe, readAlertSnapshot, () => null);
  return useMemo(() => {
    if (raw === null) return null;
    try {
      return raw ? normalizeAlertSettings(JSON.parse(raw)) : DEFAULT_ALERT_SETTINGS;
    } catch {
      return DEFAULT_ALERT_SETTINGS;
    }
  }, [raw]);
}
