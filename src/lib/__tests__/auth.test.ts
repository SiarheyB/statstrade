import { describe, it, expect, vi, beforeEach } from 'vitest';

// --- vi.hoisted для bcrypt ---
const { hash, compare } = vi.hoisted(() => ({
  hash: vi.fn(async (pw: string) => `hashed:${pw}`),
  compare: vi.fn(),
}));
vi.mock('bcrypt', () => ({
  default: { hash, compare },
}));

// --- Мок prisma (кэш версии токена) ---
const findUnique = vi.fn();
vi.mock('@/lib/db', () => ({
  prisma: { user: { findUnique: (...a: any[]) => findUnique(...a) } },
}));

// --- Мок next/headers cookies (request scope) ---
const cookieStore = new Map<string, { value: string }>();
vi.mock('next/headers', () => ({
  cookies: () => ({
    get: (n: string) => cookieStore.get(n),
    set: (n: string, v: string) => { cookieStore.set(n, { value: v }); },
    delete: (n: string | { name: string }) => { cookieStore.delete(typeof n === "string" ? n : n.name); },
  }),
}));

// --- Мок jose: SignJWT + jwtVerify через фейковую реализацию ---
// Это устраняет проблему "payload must be an instance of Uint8Array"
// (реальный jose требует криптографического секрета в Uint8Array), а нам
// нужно только поведение round-trip для юнит-тестов.
vi.mock('jose', () => {
  class FakeSignJWT {
    private payload: any;
    constructor(payload: any) { this.payload = payload; }
    setProtectedHeader() { return this; }
    setIssuedAt() { return this; }
    setExpirationTime() { return this; }
    async sign() {
      // jose кладёт claim `v` прямо в тело токена (signSession передаёт его
      // вторым аргументом в конструктор, здесь это this.payload). Кодируем
      // в base64url, чтобы jwtVerify мог раскодировать.
      return `fake.${Buffer.from(JSON.stringify(this.payload)).toString('base64url')}.sig`;
    }
  }
  async function fakeJwtVerify(token: string) {
    const parts = token.split('.');
    if (parts[0] !== 'fake') throw new Error('invalid');
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
    return { payload };
  }
  return { SignJWT: FakeSignJWT, jwtVerify: fakeJwtVerify };
});

process.env.JWT_SECRET = 'test-secret';

import {
  hashPassword,
  verifyPassword,
  signSession,
  verifySession,
  createSessionCookie,
  clearSessionCookie,
  getSession,
  createPendingCookie,
  getPendingUserId,
  clearPendingCookie,
  invalidateTokenVersionCache,
  COOKIE_NAME,
} from '@/lib/auth';

describe('auth', () => {
  beforeEach(() => {
    cookieStore.clear();
    findUnique.mockReset();
    compare.mockReset();
    hash.mockReset();
    hash.mockImplementation(async (pw: string) => `hashed:${pw}`);
  });

  describe('hashPassword / verifyPassword', () => {
    it('hashPassword + verifyPassword: совпадающий пароль → true', async () => {
      const hashed = await hashPassword('password123');
      expect(hashed).toMatch(/^hashed:/);
      compare.mockResolvedValue(true);
      expect(await verifyPassword('password123', hashed)).toBe(true);
    });
    it('verifyPassword: несовпадающий пароль → false', async () => {
      const hashed = await hashPassword('secret');
      compare.mockResolvedValue(false);
      expect(await verifyPassword('wrong', hashed)).toBe(false);
    });
  });

  describe('signSession / verifySession (round-trip)', () => {
    it('подписанный токен проверяется обратно', async () => {
      findUnique.mockResolvedValue({ tokenVersion: 0 });
      const token = await signSession({ userId: 'rt-1', email: 'a@b.com' });
      expect(token.split('.')).toHaveLength(3);
      const payload = await verifySession(token);
      // demo:false — обычная (не демо) сессия, см. lib/demoSession.ts
      expect(payload).toEqual({ userId: 'rt-1', email: 'a@b.com', demo: false });
    });
    it('демо-сессия сохраняет claim demo при round-trip', async () => {
      findUnique.mockResolvedValue({ tokenVersion: 0 });
      const token = await signSession({ userId: 'demo-1', email: 'demo@x', demo: true });
      expect(await verifySession(token)).toEqual({ userId: 'demo-1', email: 'demo@x', demo: true });
    });

    it('verifySession возвращает null для битого токена', async () => {
      expect(await verifySession('not.a.jwt')).toBeNull();
    });
  });

  describe('createSessionCookie / getSession / clearSessionCookie', () => {
    it('поздний ответ с прежним JWT не восстанавливает вход, новый вход работает', async () => {
      findUnique.mockResolvedValue({ tokenVersion: 0 });
      await createSessionCookie({ userId: 'old', email: 'old@example.com' });
      const late = cookieStore.get(COOKIE_NAME)!;
      await createPendingCookie('old');
      await clearSessionCookie();
      cookieStore.set(COOKIE_NAME, late);
      expect(await getSession()).toBeNull();
      expect(await getPendingUserId()).toBeNull();
      await createSessionCookie({ userId: 'new', email: 'new@example.com' });
      expect(await getSession()).toMatchObject({ userId: 'new' });
    });

    it('параллельные проверки одной версии выполняют один запрос и не кешируют результат после отзыва', async () => {
      const token = await signSession({ userId: 'cold', email: 'cold@example.com' });
      let finish!: (row: { tokenVersion: number }) => void;
      const slow = new Promise((resolve) => { finish = resolve; });
      findUnique.mockReturnValue(slow);
      const pending = Promise.all([verifySession(token), verifySession(token)]);
      await vi.waitFor(() => expect(findUnique).toHaveBeenCalled());
      const queries = findUnique.mock.calls.length;
      invalidateTokenVersionCache('cold');
      findUnique.mockResolvedValue({ tokenVersion: 1 });
      expect(await verifySession(token)).toBeNull();
      finish({ tokenVersion: 0 });
      await pending;
      expect(await verifySession(token)).toBeNull();
      expect(queries).toBe(1);
    });
    it('getSession возвращает null если куки нет', async () => {
      expect(await getSession()).toBeNull();
    });

    it('round-trip: куку ставим → getSession её читает', async () => {
      findUnique.mockResolvedValue({ tokenVersion: 0 });
      await createSessionCookie({ userId: 'u1', email: 'a@b.com' });
      expect(cookieStore.has(COOKIE_NAME)).toBe(true);
      const session = await getSession();
      expect(session).toEqual({ userId: 'u1', email: 'a@b.com', demo: false });
    });

    it('clearSessionCookie удаляет куку', async () => {
      await createSessionCookie({ userId: 'u1', email: 'a@b.com' });
      await clearSessionCookie();
      expect(cookieStore.has(COOKIE_NAME)).toBe(false);
      expect(await getSession()).toBeNull();
    });
  });

  describe('token-version отзыв сессий', () => {
    it("проверяет новую версию в БД без ожидания истечения кэша", async () => {
      const session = { userId: "password-change", email: "change@example.test" };
      findUnique.mockResolvedValue({ tokenVersion: 0 });
      const old = await signSession(session);
      expect(await verifySession(old)).not.toBeNull();
      findUnique.mockResolvedValue({ tokenVersion: 1 });
      expect(await verifySession(await signSession(session, 1))).not.toBeNull();
      expect(await verifySession(old)).toBeNull();
      expect(await verifySession(await signSession(session, 2))).toBeNull();
    });

    it("sees version changes made in another process on the next request", async () => {
      const session = await signSession({ userId: "remote", email: "r@example.test" });
      findUnique.mockResolvedValueOnce({ tokenVersion: 0 }).mockResolvedValueOnce({ tokenVersion: 1 });
      expect(await verifySession(session)).not.toBeNull();
      expect(await verifySession(session)).toBeNull();
    });
    it('verifySession возвращает null, если v токена != текущей версии', async () => {
      findUnique.mockResolvedValue({ tokenVersion: 5 });
      const token = await signSession({ userId: 'tv-a', email: 'a@b.com' }, 0);
      // v=0 в токене, но в БД уже 5 → отозвано
      expect(await verifySession(token)).toBeNull();
    });

    it('verifySession проходит при совпадении версий', async () => {
      findUnique.mockResolvedValue({ tokenVersion: 3 });
      const token = await signSession({ userId: 'tv-b', email: 'a@b.com' }, 3);
      expect(await verifySession(token)).toEqual({ userId: 'tv-b', email: 'a@b.com', demo: false });
    });

    it('verifySession возвращает null для удалённого пользователя, даже если v токена = 0 (регрессия)', async () => {
      // Пользователь удалён из БД → findUnique возвращает null. v=0 в токене —
      // самый частый случай (дефолт tokenVersion). Раньше `row?.tokenVersion
      // ?? 0` совпадал с этим v=0, и сессия удалённого юзера оставалась
      // рабочей до истечения JWT (до 7 дней).
      findUnique.mockResolvedValue(null);
      const token = await signSession({ userId: 'tv-deleted', email: 'ghost@x.com' }, 0);
      expect(await verifySession(token)).toBeNull();
    });

    it('invalidateTokenVersionCache очищает кэш (дальше ходит в БД)', async () => {
      // первый вызов кэширует v=0
      findUnique.mockResolvedValue({ tokenVersion: 0 });
      await verifySession(await signSession({ userId: 'tv-c', email: 'a@b.com' }, 0));
      // меняем версию в БД и сбрасываем кэш
      findUnique.mockResolvedValue({ tokenVersion: 9 });
      invalidateTokenVersionCache('tv-c');
      const token = await signSession({ userId: 'tv-c', email: 'a@b.com' }, 0);
      // кэш сброшен, БД вернула 9 → v=0 в токене уже невалиден
      expect(await verifySession(token)).toBeNull();
    });
  });

  describe('pending 2FA cookie', () => {
    const PENDING = 'ts_2fa_pending';

    it('createPendingCookie + getPendingUserId round-trip', async () => {
      await createPendingCookie('u1');
      expect(cookieStore.has(PENDING)).toBe(true);
      expect(await getPendingUserId()).toBe('u1');
    });

    it('getPendingUserId возвращает null без куки', async () => {
      expect(await getPendingUserId()).toBeNull();
    });

    it('getPendingUserId возвращает null для битого токена', async () => {
      cookieStore.set(PENDING, { value: 'bad.token' });
      expect(await getPendingUserId()).toBeNull();
    });

    it('getPendingUserId возвращает null, если claim pending неверный', async () => {
      // токен без pending=true (обычная сессия) не должен пройти
      const sessionToken = await signSession({ userId: 'u1', email: 'a@b.com' });
      cookieStore.set(PENDING, { value: sessionToken });
      expect(await getPendingUserId()).toBeNull();
    });

    it('clearPendingCookie удаляет куку', async () => {
      await createPendingCookie('u1');
      await clearPendingCookie();
      expect(cookieStore.has(PENDING)).toBe(false);
      expect(await getPendingUserId()).toBeNull();
    });
  });
});
