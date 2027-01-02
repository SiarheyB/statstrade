"use client";

import { useCloudStatus } from "@/lib/useCloudStatus";
import { Check, HardDrive } from "lucide-react";
import { useI18n } from "@/lib/i18n/provider";

// Настройки интеграции с Яндекс.Диском — второй провайдер для загрузки
// скриншотов сделок (см. CloudStorageSettings для Google Drive, тот же
// паттерн). Если у пользователя подключены оба — используется Google Drive
// (см. lib/integrations/cloudStorage.ts:PROVIDER_PRIORITY).
export default function YandexDiskSettings() {
  const { t } = useI18n();
  const { status, error, busy, disconnect } = useCloudStatus("yandex-disk");

  if (!status && error) return <p role="alert" className="text-sm text-loss">{t("settings.ydisk")} · {error}</p>;
  if (!status?.configured) return null;

  return (
    <div id="integrations-yandex" className="card p-5 mb-5">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <HardDrive size={18} className="text-faint mt-0.5 shrink-0" />
          <div>
            <h3 className="font-medium text-sm">{t("settings.ydisk")}</h3>
            <p className="text-xs text-faint mt-0.5">
              {status.connected
                ? t("settings.ydisk.linkedHint", { email: status.email ?? "" })
                : t("settings.ydiskHint")}
            </p>
          </div>
        </div>
        {status.connected && (
          <span className="inline-flex items-center gap-1.5 text-xs text-profit bg-profit/10 border border-profit/30 rounded-lg px-2.5 py-1 shrink-0">
            <Check size={13} /> {t("settings.ydisk.linked")}
          </span>
        )}
      </div>

      <div className="mt-4">
        {status.connected ? (
          <button
            onClick={disconnect}
            disabled={busy}
            className="px-3 py-2 rounded-lg input-base text-sm hover:border-border-strong disabled:opacity-50"
          >
            {t("settings.ydisk.disconnect")}
          </button>
        ) : (
          <a
            href="/api/integrations/yandex-disk/connect"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-accent/15 text-accent text-sm hover:bg-accent/25"
          >
            {t("settings.ydisk.connect")}
          </a>
        )}
      </div>

      {error && (
        <div className="mt-3 text-sm text-loss bg-loss/10 border border-loss/30 rounded-lg px-3 py-2">{error}</div>
      )}
    </div>
  );
}
