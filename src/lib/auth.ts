// Нативный bcrypt (C++): хэширование идёт в libuv thread pool, не блокируя
// event loop единственного app-процесса (bcryptjs на чистом JS блокировал его
// на ~150–300 мс на слабом CPU).
import bcrypt from "bcrypt";
import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import type { NextResponse } from "next/server";
import { prisma } from "./db";
import { COOKIE_NAME, LOGGED_OUT, SESSION_MAX_AGE_SECONDS, sessionOptions } from "./sessionCookies";

const PENDING_COOKIE = "ts_2fa_pending";
const PENDING_MAX_AGE = 60 * 10; // 10 minutes to enter the 2FA code

export type SessionPayload = {
  userId: string;
  email: string;
  /**
   * Демо-сессия «посмотреть без регистрации» (см. lib/demoSession.ts). Это
   * обычная сессия обычного пользователя в БД — отличается только тем, что
   * middleware запрещает ей любые изменяющие запросы, а UI показывает баннер.
   */
  demo?: boolean;
};

function getSecret(): Uint8Array {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error("JWT_SECRET is not set");
  return new TextEncoder().encode(secret);
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10);
}

export async function verifyPassword(
  password: string,
  hash: string,
): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

// --- Отзыв сессий через версию токена ---
// В JWT кладётся claim `v` = User.tokenVersion на момент выдачи. При проверке
// версия сверяется с текущей в БД (кэш ~60с, чтобы не ходить в БД на каждый
// запрос): после инкремента (смена пароля) все старые cookie отмирают в течение
// минуты. Токены, выданные до этой фичи (без `v`), считаются v=0 — совместимы,
// пока у юзера tokenVersion=0.
const VERSION_CACHE_MS = 60_000;
const versionCache = new Map<string, { v: number; at: number }>();
const versionLoads = new Map<string, Promise<number>>();

// -1 — служебное значение "пользователь не найден" (удалён из БД). Реальный
// tokenVersion всегда >= 0, так что -1 никогда не совпадёт ни с одним валидным
// claim `v` из JWT — сессия удалённого юзера гарантированно не пройдёт
// verifySession(), а не тихо провалидируется через ?? 0 (был баг: у только
// что удалённого юзера, чей токен ещё нёс дефолтный v=0, `row?.tokenVersion
// ?? 0` совпадал с этим v=0, и сессия оставалась рабочей до истечения JWT —
// то есть до 7 дней после удаления аккаунта из БД).
const DELETED_USER_VERSION = -1;

async function currentTokenVersion(userId: string): Promise<number> {
  const hit = versionCache.get(userId);
  const now = Date.now();
  if (hit && now - hit.at < VERSION_CACHE_MS) return hit.v;
  const pending = versionLoads.get(userId);
  if (pending) return pending;
  const load = prisma.user.findUnique({
    where: { id: userId },
    select: { tokenVersion: true },
  }).then(row => row?.tokenVersion ?? DELETED_USER_VERSION);
  versionLoads.set(userId, load);
  try {
    const v = await load;
    // Не возвращаем в кэш версию, отозванную, пока БД отвечала.
    if (versionLoads.get(userId) === load) {
      versionCache.delete(userId);
      if (versionCache.size >= 4096) versionCache.delete(versionCache.keys().next().value!);
      versionCache.set(userId, { v, at: now });
    }
    return v;
  } finally {
    if (versionLoads.get(userId) === load) versionLoads.delete(userId);
  }
}

// Сбросить кэш после инкремента tokenVersion, чтобы отзыв сработал сразу
// (в этом же процессе), а не через минуту.
export function invalidateTokenVersionCache(userId: string): void {
  versionCache.delete(userId);
  versionLoads.delete(userId);
}

export async function signSession(
  payload: SessionPayload,
  tokenVersion = 0,
): Promise<string> {
  return new SignJWT({ ...payload, demo: payload.demo === true, v: tokenVersion })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${SESSION_MAX_AGE_SECONDS}s`)
    .sign(getSecret());
}

export async function verifySession(
  token: string,
): Promise<SessionPayload | null> {
  try {
    const { payload } = await jwtVerify(token, getSecret(), { algorithms: ["HS256"] });
    if (typeof payload.userId === "string" && typeof payload.email === "string") {
      const v = typeof payload.v === "number" ? payload.v : 0;
      if (v !== (await currentTokenVersion(payload.userId))) return null;
      return { userId: payload.userId, email: payload.email, demo: payload.demo === true };
    }
    return null;
  } catch {
    return null;
  }
}

// Set the session cookie (call from a Server Action / Route Handler).
export async function createSessionCookie(
  payload: SessionPayload,
  tokenVersion = 0,
) {
  const token = await signSession(payload, tokenVersion);
  const store = await cookies();
  store.delete({ name: LOGGED_OUT, path: "/" });
  store.set(COOKIE_NAME, token, sessionOptions);
}

export async function clearSessionCookie(response?: NextResponse) {
  const store = response?.cookies ?? await cookies();
  // path ОБЯЗАТЕЛЕН и должен совпадать с path куки при установке (см. выше):
  // без него браузер удаляет куку по path текущего запроса (для
  // /api/auth/logout это "/api/auth"), а настоящая кука с path "/" остаётся
  // жива — выход с любой страницы, кроме /api/auth/*, молча не разлогинивал.
  store.delete({ name: COOKIE_NAME, path: "/" });
  store.delete({ name: PENDING_COOKIE, path: "/" });
  store.set(LOGGED_OUT, "1", sessionOptions);
}

// Read and verify the current session from cookies. Returns null when missing.
export async function getSession(): Promise<SessionPayload | null> {
  const store = await cookies();
  if (store.get(LOGGED_OUT)?.value) return null;
  const token = store.get(COOKIE_NAME)?.value;
  if (!token) return null;
  return verifySession(token);
}

// --- Pending 2FA step ---
// After the password is verified but before the TOTP code is entered, we issue a
// short-lived "pending" token. It grants NO access (the dashboard requires the
// real session cookie) — it only proves the password step passed for this user.

export async function createPendingCookie(userId: string) {
  const token = await new SignJWT({ userId, pending: true })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${PENDING_MAX_AGE}s`)
    .sign(getSecret());
  const store = await cookies();
  store.set(PENDING_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: PENDING_MAX_AGE,
  });
}

export async function getPendingUserId(): Promise<string | null> {
  const store = await cookies();
  const token = store.get(PENDING_COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, getSecret(), { algorithms: ["HS256"] });
    if (payload.pending === true && typeof payload.userId === "string") {
      return payload.userId;
    }
    return null;
  } catch {
    return null;
  }
}

export async function clearPendingCookie() {
  const store = await cookies();
  store.delete({ name: PENDING_COOKIE, path: "/" });
}

export { COOKIE_NAME };

// НЕ ДОБАВЛЯТЬ СЮДА «функции для тестов».
//
// Здесь жили generateToken / verifyToken / handleLogin / handleLogout,
// написанные ради зелёных тестов и больше нигде не вызывавшиеся. Опасны они
// были не тем, что мертвы, а тем, как выглядели: handleLogin — «обработчик
// входа» в модуле аутентификации, который НЕ проверял twoFactorEnabled и
// выдавал cookie с tokenVersion = 0 вместо настоящего. Первый же, кто
// подключил бы её «чтобы не дублировать код», получил бы тихий обход второго
// фактора и неотзываемую сессию. generateToken подписывала валидную сессию на
// произвольный userId с зашитым email — при совпадении с ADMIN_EMAILS это
// сразу админ.
//
// Вход целиком живёт в /api/auth/login и /api/auth/2fa/login: там и лимиты, и
// второй фактор, и настоящий tokenVersion. Тесты проверяют их, а не копии.
