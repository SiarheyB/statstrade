import type { Locale } from "@/lib/i18n/core";

// Translate the application's known API responses. Preserve unknown broker
// diagnostics verbatim so support can still match them to the source system.
const messages = [
  ["Не авторизован", "Sign in to continue."],
  ["Сессия устарела — выйдите и войдите снова", "Your session expired. Sign in again."],
  ["Внутренняя ошибка сервера", "Internal server error."],
  ["Слишком много попыток, попробуйте позже", "Too many attempts. Try again later."],
  ["Некорректный запрос", "Invalid request."],
  ["Проверьте данные", "Check the information you entered."],
  ["Ошибка сети", "Network error"],
  ["Ошибка", "Error"],
  ["Аккаунт не найден", "Account not found."],
  ["Введите API key и secret", "Enter your API key and secret."],
  ["Для OKX требуется passphrase", "Enter your OKX passphrase."],
  ["Эта биржа сейчас отключена", "This exchange is currently disabled."],
  ["Неподдерживаемая биржа", "Unsupported exchange."],
  ["Неизвестная биржа", "Unknown exchange."],
  ["Неизвестный таймфрейм", "Unknown timeframe."],
  ["Некорректный таймфрейм", "Invalid timeframe."],
  ["Некорректный символ", "Invalid symbol."],
  ["Некорректный часовой пояс", "Invalid time zone."],
  ["Нет данных по этому символу/бирже", "No data for this symbol on this exchange."],
  ["Раздел «Карта ордеров» временно отключён администратором.", "The administrator has temporarily disabled the order map."],
  ["Раздел «Карта ликвидаций» временно отключён администратором.", "The administrator has temporarily disabled the liquidation map."],
  ["На счёте уже есть реальные сделки — демо-данные не загружены", "The account already has real trades. No demo data was added."],
  ["Нет загрузок для отката", "There are no imports to undo."],
  ["Импорт доступен только для аккаунтов MetaTrader", "Import is only available for MetaTrader accounts."],
  ["Файл не выбран", "Select a file."],
  ["Ожидается файл отчёта", "Select a report file."],
  ["Файл слишком большой (макс. 10 МБ)", "The file exceeds the 10 MB limit."],
  ["Не удалось распаковать файл или он слишком большой (макс. 10 МБ)", "The file could not be unpacked or exceeds the 10 MB limit."],
  ["В файле не найдено закрытых сделок", "No closed trades were found in this file."],
  ["Не указано имя плейбука", "Enter a playbook name."],
  ["Слишком частая синхронизация, попробуйте позже", "Sync is temporarily limited. Try again later."],
  ["Введите код из приложения", "Enter the code from your authenticator app."],
  ["Двухфакторная аутентификация не включена", "Two-factor authentication is disabled."],
  ["Двухфакторная аутентификация не настроена", "Two-factor authentication has not been configured."],
  ["Двухфакторная аутентификация уже включена", "Two-factor authentication is already enabled."],
  ["Сначала начните настройку (нет ключа)", "Start setup first to generate a key."],
  ["Неверный код", "Invalid code."],
  ["Неверный код, попробуйте ещё раз", "Invalid code. Try again."],
  ["Неверный текущий пароль", "Incorrect current password."],
  ["Неверный пароль", "Incorrect password."],
  ["Сессия подтверждения истекла, войдите снова", "Verification expired. Sign in again."],
  ["Пользователь не найден", "User not found."],
  ["Сначала задайте пароль, иначе потеряете доступ к аккаунту", "Set a password first to keep access to your account."],
  ["Проверка не пройдена, обновите страницу и попробуйте снова", "Verification failed. Refresh the page and try again."],
  ["Не удалось проверить вход через Google", "Could not verify Google sign-in."],
  ["Не удалось проверить аккаунт Google", "Could not verify the Google account."],
  ["Этот аккаунт Google уже привязан к другому пользователю", "This Google account is already linked to another user."],
  ["Проверьте сообщение", "Check your message."],
  ["Обращение не найдено", "Ticket not found."],
  ["Обращение закрыто — создайте новое", "This ticket is closed. Open a new one."],
  ["Счёт не найден", "Account not found."],
  ["Начало периода позже его конца", "The start date must be on or before the end date."],
  ["Укажите, на сколько выдать ссылку", "Choose how long the link should remain active."],
  ["Слишком много загрузок, попробуйте позже", "Too many uploads. Try again later."],
  ["Некорректный tradeKey", "Invalid trade identifier."],
  ["Файл не найден в запросе", "No file was received."],
  ["Ожидается multipart/form-data запрос", "Expected a multipart form upload."],
  ["Облачное хранилище не подключено — подключите его в настройках", "Connect cloud storage in Settings."],
  ["Не удалось обновить доступ к облаку, попробуйте позже", "Could not renew cloud access. Try again later."],
  ["Файл не распознан как изображение (поддерживаются PNG, JPEG, WEBP, GIF)", "Choose a PNG, JPEG, WebP or GIF image."],
  ["Не удалось загрузить файл в облако", "Could not upload the file to cloud storage."],
  ["Функция отключена", "This feature is disabled."],
] as const;

const en = new Map<string, string>(messages);
const ru = new Map<string, string>(messages.map(([original, translated]) => [translated, original]));
const mergeErrors = new Map<string, [string, string]>([
  ["tooFew", ["Выберите хотя бы две позиции.", "Select at least two positions."]],
  ["notFound", ["Позиция не найдена. Обновите список.", "Position not found. Refresh the list."]],
  ["alreadyGrouped", ["Одна из позиций уже объединена.", "One of these positions is already grouped."]],
  ["badKey", ["Некорректный идентификатор позиции.", "Invalid position ID."]],
]);

export function apiMessage(message: string, locale: Locale): string {
  if (locale === "en") {
    const limit = /^Достигнут лимит активных ссылок \((\d+)\)/.exec(message);
    if (limit) return "You have reached the limit of " + limit[1] + " active links. Revoke one before creating another.";
    const size = /^Файл слишком большой \(максимум (\d+) МБ\)/.exec(message);
    if (size) return "The file exceeds the " + size[1] + " MB limit.";
  }
  const merge = mergeErrors.get(message);
  if (merge) return merge[locale === "ru" ? 0 : 1];
  return (locale === "ru" ? ru : en).get(message) ?? message;
}
