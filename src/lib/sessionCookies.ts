// Общие параметры для edge middleware и серверных обработчиков (без bcrypt/БД).
export const COOKIE_NAME = "ts_session";
export const SESSION_MAX_AGE_SECONDS = 5 * 60 * 60;
// Ставится только при выходе, снимается только при явном входе. Поздний
// ответ со скользящим продлением может перезаписать ts_session, но не эту cookie.
export const LOGGED_OUT = "ts_logged_out";
export const sessionOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax",
  path: "/",
  maxAge: SESSION_MAX_AGE_SECONDS,
} as const;
