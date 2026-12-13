import { vi } from 'vitest';

/*
 * Shared mocks for API route handlers (integration tests).
 *
 * These mocks are applied globally via vi.mock() calls so that API route tests
 * can run without a real backend. They override implementations while preserving
 * the expected module structure.
 *
 * NOTE: featureConfig / news / exchangeToggle are mocked with a plain object
 * (no importOriginal) because their underlying modules pull in heavy deps that
 * crash under vitest (prisma, ccxt). The route handlers only touch the few
 * functions listed here, so a partial mock is enough.
 */

/* --- Auth control handles (call from tests to set the resolved session) --- */
export const mockGetAuthUser = vi.fn();
export const mockGetAdminSession = vi.fn();
export const mockRecordAudit = vi.fn();

export function asUser(over: Record<string, unknown> = {}) {
  mockGetAuthUser.mockResolvedValue({ userId: 'u1', email: 'user@example.com', ...over });
}

export function asGuest() {
  mockGetAuthUser.mockResolvedValue(null);
}

export function asAdmin(over: Record<string, unknown> = {}) {
  mockGetAdminSession.mockResolvedValue({ userId: 'a1', email: 'admin@example.com', ...over });
}

export function asNonAdmin() {
  mockGetAdminSession.mockResolvedValue(null);
}

export function asNonUser() {
  mockGetAuthUser.mockResolvedValue(null);
}

/* --- Prisma mock: nested vi.fns with safe defaults; override per test --- */
export const mockPrisma = {
  $queryRaw: vi.fn().mockResolvedValue([]),
  $queryRawUnsafe: vi.fn().mockResolvedValue([{ n: 0 }]),
  $transaction: vi.fn((args: unknown) => {
    if (Array.isArray(args)) return Promise.all(args as Promise<unknown>[]);
    // Интерактивная форма: прогоняем колбэк на том же моке, иначе код внутри
    // транзакции в тестах просто не выполняется.
    if (typeof args === "function") {
      return Promise.resolve((args as (tx: unknown) => unknown)(mockPrisma));
    }
    return Promise.resolve([]);
  }),
  $executeRaw: vi.fn().mockResolvedValue(0),

  collectorConfig: {
    findMany: vi.fn().mockResolvedValue([]),
    upsert: vi.fn().mockResolvedValue({}),
    deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
  },

  exchangeAccount: {
    findMany: vi.fn().mockResolvedValue([]),
    findUnique: vi.fn().mockResolvedValue(null),
    findFirst: vi.fn().mockResolvedValue(null),
    create: vi.fn().mockResolvedValue({}),
    update: vi.fn().mockResolvedValue({}),
    delete: vi.fn().mockResolvedValue({}),
  },
  trade: {
    findMany: vi.fn().mockResolvedValue([]),
    count: vi.fn().mockResolvedValue(0),
  },
  tradeHourly: {
    findMany: vi.fn().mockResolvedValue([]),
    aggregate: vi.fn().mockResolvedValue({ _sum: { netPnl: null } }),
  },

  fill: {
    count: vi.fn().mockResolvedValue(0),
    findMany: vi.fn().mockResolvedValue([]),
    // Счётчики филлов по счетам — одним групповым запросом (см. /api/accounts).
    groupBy: vi.fn().mockResolvedValue([]),
  },

  riskProfile: {
    findMany: vi.fn().mockResolvedValue([]),
    upsert: vi.fn().mockResolvedValue({}),
    deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
  },

  importedTrade: {
    findMany: vi.fn().mockResolvedValue([]),
    findFirst: vi.fn().mockResolvedValue(null),
    createMany: vi.fn().mockResolvedValue({ count: 0 }),
    deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    groupBy: vi.fn().mockResolvedValue([]),
  },

  user: {
    findFirst: vi.fn().mockResolvedValue(null),
    create: vi.fn(),
    findUnique: vi.fn().mockResolvedValue(null),
    update: vi.fn().mockResolvedValue({}),
  },

  tradeAnnotation: {
    findMany: vi.fn().mockResolvedValue([]),
    upsert: vi.fn().mockResolvedValue({}),
    findUnique: vi.fn().mockResolvedValue(null),
    updateMany: vi.fn().mockResolvedValue({ count: 0 }),
  },

  adminAudit: { create: vi.fn().mockResolvedValue({}) },

  errorLog: {
    create: vi.fn().mockResolvedValue({}),
    findMany: vi.fn().mockResolvedValue([]),
    count: vi.fn().mockResolvedValue(0),
    delete: vi.fn().mockResolvedValue({}),
    deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    updateMany: vi.fn().mockResolvedValue({ count: 0 }),
  },

  // --- Models used by admin / support / playbooks / share-links route tests ---
  donateWallet: {
    findMany: vi.fn().mockResolvedValue([]),
    findUnique: vi.fn().mockResolvedValue(null),
    create: vi.fn().mockResolvedValue({}),
    update: vi.fn().mockResolvedValue({}),
    delete: vi.fn().mockResolvedValue({}),
    aggregate: vi.fn().mockResolvedValue({ _max: { sortOrder: 0 } }),
  },

  exchangeToggle: {
    findMany: vi.fn().mockResolvedValue([]),
    findUnique: vi.fn().mockResolvedValue(null),
    upsert: vi.fn().mockResolvedValue({}),
    deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
  },

  playbook: {
    findMany: vi.fn().mockResolvedValue([]),
    findUnique: vi.fn().mockResolvedValue(null),
    findFirst: vi.fn().mockResolvedValue(null),
    create: vi.fn().mockResolvedValue({}),
    update: vi.fn().mockResolvedValue({}),
    delete: vi.fn().mockResolvedValue({}),
    upsert: vi.fn().mockResolvedValue({}),
    deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    count: vi.fn().mockResolvedValue(0),
  },

  shareLink: {
    count: vi.fn().mockResolvedValue(0),
    updateMany: vi.fn().mockResolvedValue({count:0}),
    findMany: vi.fn().mockResolvedValue([]),
    findUnique: vi.fn().mockResolvedValue(null),
    findFirst: vi.fn().mockResolvedValue(null),
    create: vi.fn().mockResolvedValue({}),
    update: vi.fn().mockResolvedValue({}),
    delete: vi.fn().mockResolvedValue({}),
  },

  supportTicket: {
    findMany: vi.fn().mockResolvedValue([]),
    findUnique: vi.fn().mockResolvedValue(null),
    findFirst: vi.fn().mockResolvedValue(null),
    create: vi.fn().mockResolvedValue({}),
    update: vi.fn().mockResolvedValue({}),
    delete: vi.fn().mockResolvedValue({}),
  },

  supportMessage: {
    groupBy: vi.fn().mockResolvedValue([]),
    findMany: vi.fn().mockResolvedValue([]),
    create: vi.fn().mockResolvedValue({}),
    count: vi.fn().mockResolvedValue(0),
    updateMany: vi.fn().mockResolvedValue({ count: 0 }),
  },

  // --- Forex / drawings / integrations / misc models ---
  fxCandle: {
    findMany: vi.fn().mockResolvedValue([]),
    findFirst: vi.fn().mockResolvedValue(null),
  },
  favouriteTicker: {
    findMany: vi.fn().mockResolvedValue([]),
    findUnique: vi.fn().mockResolvedValue(null),
    count: vi.fn().mockResolvedValue(0),
    create: vi.fn().mockResolvedValue({}),
    upsert: vi.fn().mockResolvedValue({}),
    delete: vi.fn().mockResolvedValue({}),
    deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
  },
  cloudStorageAccount: {
    findUnique: vi.fn().mockResolvedValue(null),
    findFirst: vi.fn().mockResolvedValue(null),
    upsert: vi.fn().mockResolvedValue({}),
    update: vi.fn().mockResolvedValue({}),
    delete: vi.fn().mockResolvedValue({}),
  },
  fxCollectorConfig: {
    findMany: vi.fn().mockResolvedValue([]),
    upsert: vi.fn().mockResolvedValue({}),
    update: vi.fn().mockResolvedValue({}),
    delete: vi.fn().mockResolvedValue({}),
  },
  userDrawing: {
    findMany: vi.fn().mockResolvedValue([]),
    findFirst: vi.fn().mockResolvedValue(null),
    create: vi.fn().mockResolvedValue({}),
    update: vi.fn().mockResolvedValue({}),
    delete: vi.fn().mockResolvedValue({}),
  },
  announcement: {
    findMany: vi.fn().mockResolvedValue([]),
    findUnique: vi.fn().mockResolvedValue(null),
    create: vi.fn().mockResolvedValue({}),
    update: vi.fn().mockResolvedValue({}),
    delete: vi.fn().mockResolvedValue({}),
  },
  announcementRead: {
    findMany: vi.fn().mockResolvedValue([]),
    createMany: vi.fn().mockResolvedValue({ count: 0 }),
    upsert: vi.fn().mockResolvedValue({}),
  },
  // Последний снимок стакана — одна строка на (symbol, exchange). Из неё
  // админка берёт live-превью вместо двух проходов по сырому ObSnapshot.
  obLatestBook: {
    findUnique: vi.fn().mockResolvedValue(null),
    findMany: vi.fn().mockResolvedValue([]),
  },

  // Used by /api/orderflow/history (via lib/orderflow.ts fetchOrderflowCandlesBefore)
  obCandle: {
    findMany: vi.fn().mockResolvedValue([]),
    // Список символов берётся через GROUP BY, а не выгрузкой всех свечей.
    groupBy: vi.fn().mockResolvedValue([]),
  },
  levelSetup: {
    findMany: vi.fn().mockResolvedValue([]),
    deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    createMany: vi.fn().mockResolvedValue({ count: 0 }),
    count: vi.fn().mockResolvedValue(0),
    groupBy: vi.fn().mockResolvedValue([]),
    findFirst: vi.fn().mockResolvedValue(null),
  },

  cronHeartbeat: {
    findUnique: vi.fn().mockResolvedValue(null),
    upsert: vi.fn().mockResolvedValue({}),
  },

  // Личные уведомления колокольчика (/api/notifications).
  userNotification: {
    findMany: vi.fn().mockResolvedValue([]),
    updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    create: vi.fn().mockResolvedValue({}),
    deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
  },

  // История «риска на сделку» (/api/risk/settings → lib/riskHistory.server).
  riskProfileVersion: {
    findMany: vi.fn().mockResolvedValue([]),
    createMany: vi.fn().mockResolvedValue({ count: 0 }),
  },

  // Подписки на уровни (/api/recommendations/alerts).
  levelAlert: {
    findMany: vi.fn().mockResolvedValue([]),
    findUnique: vi.fn().mockResolvedValue(null),
    upsert: vi.fn().mockResolvedValue({}),
    deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    update: vi.fn().mockResolvedValue({}),
    count: vi.fn().mockResolvedValue(0),
  },
};

/* --- Core module mocks (auth / admin / db) --- */

vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  getAuthUser: (...a: unknown[]) => mockGetAuthUser(...a),
}));

vi.mock('@/lib/admin', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/admin')>()),
  getAdminSession: (...a: unknown[]) => mockGetAdminSession(...a),
  recordAudit: (...a: unknown[]) => mockRecordAudit(...a),
}));

vi.mock('@/lib/db', () => ({ prisma: mockPrisma }));

/* --- Module-level mocks --- */

/* NOTE: @/lib/analytics/positions and @/lib/risk are NOT mocked here — the
 * risk route test (src/app/api/risk/__tests__/route.test.ts) provides its own
 * detailed vi.mock with mockImplementation for those two modules. */

/* featureConfig: routes call getFeatureConfig / setFeatureConfig / getAllFeatureConfigs.
 * Дефолт — enabled:true (как в проде для фичи без строки в БД): тесты про
 * forex/game и т.п. подменяют свой accessError-хелпер отдельным vi.mock и
 * этот дефолт не видят, а более новые общие выключатели (orderflow, liqmap,
 * econcal, news) читают getFeatureConfig напрямую — без дефолта здесь
 * getFeatureConfig() возвращал бы undefined и роут падал бы ещё до проверки
 * того, что тест вообще хочет проверить. */
export const mockFeatureConfig = {
  getFeatureConfig: vi.fn().mockResolvedValue({ enabled: true }),
  setFeatureConfig: vi.fn(),
  getAllFeatureConfigs: vi.fn(),
};

vi.mock('@/lib/featureConfig', () => mockFeatureConfig);

export const mockNews = { getNews: vi.fn() };
/* news: routes call getNews / refreshNews + asLang; asLang is pure, keep real */
vi.mock('@/lib/news', async () => {
  const mod = await vi.importActual<typeof import('@/lib/news')>('@/lib/news');
  return {
    ...mod,
    getNews: mockNews.getNews,
    refreshNews: vi.fn(),
    // Настройки ленты из карточки на /admin/content — ходят в prisma напрямую.
    getRetentionDays: vi.fn(),
    setRetentionDays: vi.fn(),
  };
});

/* exchangeToggle: routes call getEnabledExchangeMetas / isExchangeEnabled /
 * getAllExchangeToggles; the real module pulls in ccxt via ./exchanges, so we
 * mock the whole module. */
export const mockExchangeToggle = {
  getEnabledExchangeMetas: vi.fn().mockResolvedValue([]),
  isExchangeEnabled: vi.fn(async () => true),
  getAllExchangeToggles: vi.fn().mockResolvedValue([]),
};
vi.mock('@/lib/exchangeToggle', () => ({
  getEnabledExchangeMetas: mockExchangeToggle.getEnabledExchangeMetas,
  isExchangeEnabled: mockExchangeToggle.isExchangeEnabled,
  getAllExchangeToggles: mockExchangeToggle.getAllExchangeToggles,
}));
