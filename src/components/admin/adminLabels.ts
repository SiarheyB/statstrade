import type { Locale } from "@/lib/i18n/core";

// Only format known enum values. Account labels, support messages, logs and
// diagnostic text supplied by exchanges must stay exactly as they arrived.
const ruLabels = new Map([
  ["desktop", "Компьютер"], ["mobile", "Телефон"], ["tablet", "Планшет"],
  ["bot", "Бот"], ["unknown", "Неизвестно"],
  ["manual", "Вручную"], ["exchange", "Биржа"], ["api", "API"],
  ["mt4", "MT4"], ["mt5", "MT5"],
  ["spot", "Спот"], ["futures", "Фьючерсы"], ["both", "Спот и фьючерсы"],
  ["idle", "Ожидание"], ["syncing", "Синхронизация"], ["error", "Ошибка"],
]);

export function adminLabel(locale: Locale, value: string) {
  return locale === "ru" ? ruLabels.get(value) ?? value : value;
}

const messages = [
  ["Некорректный запрос", "Invalid request"],
  ["Проверьте данные", "Check the entered values"],
  ["Неизвестный фид", "Unknown feed"],
  ["Пользователь не найден", "User not found"],
  ["Аккаунт не найден", "Account not found"],
  ["Синхронизация доступна только для биржевых аккаунтов (CCXT)", "Only exchange accounts (CCXT) can sync"],
  ["Нельзя удалить свой аккаунт", "You cannot delete your own account"],
  ["Нельзя удалить администратора", "You cannot delete an administrator"],
  ["Неизвестное действие", "Unknown action"],
  ["Не указан id", "Missing ID"],
  ["Нужны id и action", "An ID and an action are required"],
  ["Выберите файл", "Choose a file"],
  ["Нужен файл .ex5", "Choose an .ex5 file"],
  ["Укажите версию, например 2.11", "Enter a version, e.g. 2.11"],
  ["Файл пустой", "The file is empty"],
  ["Файл слишком большой (максимум 5 МБ)", "The file exceeds 5 MB"],
  ["Файл не найден", "File not found"],
  ["Некорректное имя файла", "Invalid file name"],
  ["Нужно корректное имя файла (.sql или .jsonl)", "Choose a valid .sql or .jsonl file"],
  ["Этой операции файл не нужен", "This operation does not require a file"],
  ["Операция не найдена", "Operation not found"],
  ["Не удалось получить список файлов", "Failed to list files"],
  ["Ошибка сети", "Failed to fetch"],
  ["Нет доступа", "Admin access required"],
];

export function adminError(locale: Locale, message: unknown, fallback: string) {
  if (typeof message !== "string" || !message) return fallback;
  const pair = messages.find(([ru, en]) => ru === message || en === message);
  if (pair) return pair[locale === "en" ? 1 : 0];
  return locale === "en" && /[А-Яа-яЁё]/.test(message) ? fallback : message;
}
