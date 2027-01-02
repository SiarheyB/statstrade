"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { Upload, Trash2, ImageIcon, Loader2 } from "lucide-react";
import { apiMessage } from "@/lib/i18n/apiMessage";
import { useI18n } from "@/lib/i18n/provider";
import { buildTradeImageName } from "@/lib/tradeImageName";
import { MAX_IMAGE_BYTES, ALLOWED_IMAGE_LABEL } from "@/lib/imageValidation";

const ACCEPTED = "image/png,image/jpeg,image/webp,image/gif";
const MAX_IMAGE_MB = MAX_IMAGE_BYTES / (1024 * 1024);

// Ячейка колонки «Изображение» в таблице сделок. Три состояния:
//  1. Ни один облачный провайдер не подключён → ссылка в настройки.
//  2. Подключён, ссылки нет → кнопка «Загрузить» (выбор файла → аплоад).
//  3. Ссылка есть → короткая метка (открывает модалку) + корзина (удаляет
//     только ссылку у нас, файл в облаке пользователя не трогаем).
export default function TradeImageCell({
  tradeKey,
  symbol,
  entryTime,
  result,
  pattern,
  imageUrl,
  connected,
  onUploaded,
  onDeleted,
  onPreview,
}: {
  tradeKey: string;
  // Только для человекочитаемого имени файла на диске (символ_дата_результат)
  // и структуры папок (год-месяц/паттерн) — сама привязка идёт по tradeKey,
  // см. /api/trade-images.
  symbol: string;
  entryTime: string;
  result: string;
  pattern: string | null;
  imageUrl: string | null;
  connected: boolean;
  onUploaded: (url: string, provider: string, publicUrl: string | null) => void;
  onDeleted: () => void;
  onPreview: (url: string) => void;
}) {
  const { t, locale } = useI18n();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleFile(file: File) {
    setError(null);
    if (file.size > MAX_IMAGE_BYTES) {
      setError(t("trades.image.tooLarge"));
      return;
    }
    setBusy(true);
    try {
      const form = new FormData();
      form.append("tradeKey", tradeKey);
      form.append("symbol", symbol);
      form.append("entryTime", entryTime);
      form.append("result", result);
      if (pattern) form.append("pattern", pattern);
      form.append("file", file);
      const res = await fetch("/api/trade-images", { method: "POST", body: form });
      const d = await res.json();
      if (!res.ok) {
        setError(apiMessage(d.error ?? t("trades.image.uploadError"), locale));
        return;
      }
      onUploaded(d.imageUrl, d.imageProvider, d.imagePublicUrl ?? null);
    } catch {
      setError(t("trades.image.uploadError"));
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/trade-images?tradeKey=${encodeURIComponent(tradeKey)}`, {
        method: "DELETE",
      });
      if (res.ok) onDeleted();
    } finally {
      setBusy(false);
    }
  }

  if (!connected) {
    return (
      <Link
        href="/dashboard/settings#integrations"
        className="text-xs text-faint hover:text-accent whitespace-nowrap"
        onClick={(e) => e.stopPropagation()}
      >
        {t("trades.image.connectHint")}
      </Link>
    );
  }

  if (imageUrl) {
    // Подписью служит то же имя, под которым файл лежит в облаке
    // пользователя (см. lib/tradeImageName), а не домен/провайдер — так
    // ссылку в таблице легко сопоставить с файлом на диске. Расширения нет:
    // в БД хранится только ссылка, реальный формат мы тут не знаем.
    const label = buildTradeImageName(symbol, entryTime, result, tradeKey);
    return (
      <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          onClick={() => onPreview(imageUrl)}
          className="inline-flex items-center gap-1 text-xs text-accent hover:underline max-w-[170px] truncate"
          title={imageUrl}
        >
          <ImageIcon size={13} className="shrink-0" />
          <span className="truncate">{label}</span>
        </button>
        <button
          type="button"
          onClick={handleDelete}
          disabled={busy}
          aria-label={t("trades.image.remove")}
          className="text-faint hover:text-loss disabled:opacity-50 shrink-0"
        >
          {busy ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
        </button>
      </div>
    );
  }

  return (
    <div onClick={(e) => e.stopPropagation()}>
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPTED}
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) handleFile(f);
        }}
      />
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        disabled={busy}
        title={t("trades.image.formatsHint", { formats: ALLOWED_IMAGE_LABEL, maxMb: MAX_IMAGE_MB })}
        className="inline-flex items-center gap-1 text-xs text-faint hover:text-accent disabled:opacity-50 whitespace-nowrap"
      >
        {busy ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />}
        {t("trades.image.upload")}
      </button>
      {error ? (
        <div className="text-[10px] text-loss mt-0.5 max-w-[160px]">{error}</div>
      ) : (
        <div className="text-[10px] text-faint mt-0.5 max-w-[160px]">
          {t("trades.image.formatsHint", { formats: ALLOWED_IMAGE_LABEL, maxMb: MAX_IMAGE_MB })}
        </div>
      )}
    </div>
  );
}
