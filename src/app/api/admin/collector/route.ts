import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getAdminSession, notFound, listCollectorFeeds } from "@/lib/admin";
import { serverError } from "@/lib/api";
import { closedDepthMinute, EXCHANGES, MINUTE, SYMBOLS } from "@/lib/depth";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

// Раздел «Карта ордеров» админ-панели. Совмещает два источника:
//  1) живой статус collector-сервиса (GET /metrics, Bearer-токен) — synced,
//     resync, темп записи; деградирует мягко, если сервис недоступен.
//  2) агрегаты по факту записи в Postgres (таблицы Ob*) — скорость наполнения,
//     свежесть (lag) и live-превью последнего снимка стакана.
//
// Все частые агрегаты считаются ТОЧЕЧНО по каждому фиду через индекс
// (symbol, exchange, t) — мгновенно при любом размере таблиц. Раньше здесь был
// GROUP BY по всей ObSnapshot (десятки млн строк): на слабом сервере скан
// держал запрос дольше таймаута туннеля, и админка получала 502.
// Единственный по-настоящему тяжёлый показатель — count(*) на фид — вынесен в
// отдельный кэш с длинным TTL.

type FeedRow = {
  symbol: string;
  exchange: string;
  total: number;
  last_min: number;
  last_hour: number;
  last_t: Date | null;
  oldest_t: Date | null;
};

type SeriesRow = { exchange: string; minute: Date; c: number };
type PreviewRow = { price: number; bidVol: number; askVol: number };

type RetentionAges = {
  snapshot: { oldestT: string | null; cleanupInMs: number | null } | null;
  trade: { oldestT: string | null; cleanupInMs: number | null } | null;
};

async function fetchCollectorMetrics(): Promise<{ ok: boolean; data?: unknown; error?: string }> {
  const base = process.env.COLLECTOR_URL;
  const token = process.env.COLLECTOR_METRICS_TOKEN;
  if (!base || !token) return { ok: false, error: "COLLECTOR_URL / COLLECTOR_METRICS_TOKEN не заданы" };
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4000);
    const res = await fetch(`${base.replace(/\/$/, "")}/metrics`, {
      headers: { authorization: `Bearer ${token}` },
      cache: "no-store",
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return { ok: false, error: `collector ответил ${res.status}` };
    return { ok: true, data: await res.json() };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

// Раньше «время до очистки» считалось через RetentionEpoch.epoch_start,
// который коллектор сбрасывает на NOW() при каждом реальном дропе партиции
// ([collector/index.mjs] updateEpoch). При дневных партициях и недельном
// ретеншне дроп происходит примерно раз в сутки — то есть epoch_start
// сбрасывался почти каждый день, и счётчик в UI вечно показывал что-то
// около полного retentionDays вместо честного обратного отсчёта (баг,
// репортнутый пользователем: "вчера было 5-6 дней, сегодня снова 7").
//
// Партиции — это метаданные каталога Postgres (pg_class/pg_inherits), а не
// данные таблицы, поэтому их можно читать напрямую и дёшево (без скана
// строк) — в отличие от MIN(t) на десятках млн строк. Следующая реальная
// очистка произойдёт, когда verhняя граница САМОЙ СТАРОЙ существующей
// партиции станет старше cutoff = NOW() - retentionDays, т.е. в момент
// hi + retentionDays. Это и есть честное «время до следующей очистки».
async function nextPartitionCleanup(
  tbl: string,
  retentionDays: number,
): Promise<{ oldestT: string; cleanupInMs: number } | null> {
  const rows = await prisma.$queryRawUnsafe<{ hi: Date | null }[]>(
    `SELECT min(hi) AS hi FROM (
       SELECT (regexp_match(pg_get_expr(c.relpartbound, c.oid), 'TO \\(''([^'']+)''\\)'))[1]::timestamptz AS hi
       FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
       WHERE i.inhparent = '"${tbl}"'::regclass
         AND pg_get_expr(c.relpartbound, c.oid) <> 'DEFAULT'
     ) sub`,
  );
  const hi = rows[0]?.hi;
  if (!hi) return null;
  const cleanupAt = new Date(hi).getTime() + retentionDays * 86_400_000;
  return { oldestT: new Date(hi).toISOString(), cleanupInMs: Math.max(0, cleanupAt - Date.now()) };
}

// Список фидов — «прыгающим» обходом PK вместо DISTINCT по всей таблице,
// см. listCollectorFeeds в lib/admin.ts (там же почему).
// Фолбэк, пока rollup пуст (свежий деплой): DISTINCT по снапшотам за сутки —
// партиции ограничивают скан одним-двумя днями.
async function listFeeds(): Promise<{ symbol: string; exchange: string }[]> {
  const fromRollup = await listCollectorFeeds();
  if (fromRollup.length > 0) return fromRollup;
  return prisma.$queryRaw<{ symbol: string; exchange: string }[]>`
    SELECT DISTINCT symbol, exchange FROM "ObSnapshot"
    WHERE t > now() - interval '24 hours'
    ORDER BY symbol, exchange
  `;
}

// --- Тотальные счётчики (count(*) на фид) — единственный тяжёлый агрегат.
// Индексный подсчёт миллионов записей занимает секунды, поэтому TTL длинный.
const TOTALS_TTL_MS = 10 * 60_000;
let totalsCache: { at: number; data: Map<string, { total: number; oldest: Date | null }> } | null = null;
let totalsInflight: Promise<Map<string, { total: number; oldest: Date | null }>> | null = null;

async function getTotals(
  feeds: { symbol: string; exchange: string }[],
): Promise<Map<string, { total: number; oldest: Date | null }>> {
  if (totalsCache && Date.now() - totalsCache.at < TOTALS_TTL_MS) return totalsCache.data;
  if (totalsInflight) return totalsInflight;
  totalsInflight = (async () => {
    const map = new Map<string, { total: number; oldest: Date | null }>();
    // Параллельно — каждый фид по своему индексу (symbol, exchange, t).
    // Последовательный запуск нескольких COUNT(*) на 180M строк превышает
    // таймаут (504). При параллельном — все финишируют за время самого
    // медленного.
    // Используем ObSnapshotRollup (7.4M строк) вместо ObSnapshot (180M строк)
    // — в 24 раза меньше, результат практически тот же.
    const results = await Promise.all(
      feeds.map((f) =>
        prisma
          .$queryRaw<{ total: number; oldest: Date | null }[]>`
            SELECT sum(n)::int AS total, min(bucket) AS oldest FROM (
              SELECT count(*) n, min(bucket) bucket FROM "ObSnapshotRollup" WHERE symbol=${f.symbol} AND exchange=${f.exchange}
              UNION ALL SELECT sum(cardinality(ticks)),min(bucket) FROM "ObRollupBucket"
                WHERE symbol=${f.symbol} AND exchange=${f.exchange} AND "tickSize" IS NOT NULL
            ) totals
          `
          .then((r) => ({ key: `${f.symbol}|${f.exchange}`, total: r[0]?.total ?? 0, oldest: r[0]?.oldest ?? null })),
      ),
    );
    for (const r of results) map.set(r.key, { total: r.total, oldest: r.oldest });
    totalsCache = { at: Date.now(), data: map };
    return map;
  })().finally(() => {
    totalsInflight = null;
  });
  return totalsInflight;
}

// --- Быстрые агрегаты (индексные точечные запросы) — кэш на 10с, чтобы
// несколько вкладок админки не дублировали работу.
type HeavyStats = {
  feeds: FeedRow[];
  series: SeriesRow[];
  tableStats: { tbl: string; last_min: number; last_t: Date | null }[];
  collector: Awaited<ReturnType<typeof fetchCollectorMetrics>>;
  retentionAges: RetentionAges;
};
const HEAVY_TTL_MS = 10_000;
let heavyCache: { at: number; data: HeavyStats } | null = null;
let heavyInflight: Promise<HeavyStats> | null = null;

async function getHeavyStats(): Promise<HeavyStats> {
  if (heavyCache && Date.now() - heavyCache.at < HEAVY_TTL_MS) return heavyCache.data;
  if (heavyInflight) return heavyInflight; // не запускать несколько сборов параллельно
  heavyInflight = (async () => {
    const feedList = await listFeeds();
    const totals = await getTotals(feedList);

    // Свежесть/темп на фид: max(t) и счётчики за минуту/час — range-скан по
    // индексу (symbol, exchange, t), читает только последние записи фида.
    // Параллельно, чтобы не ждать последовательно (как и getTotals выше).
    const feedRows = await Promise.all(
      feedList.map((f) =>
        prisma
          .$queryRaw<{ last_min: number; last_hour: number; last_t: Date | null }[]>`
          SELECT
            (SELECT count(*)::int FROM "ObSnapshot"
              WHERE symbol = ${f.symbol} AND exchange = ${f.exchange}
                AND t > now() - interval '1 minute') +
            (SELECT coalesce(sum(levels),0)::int FROM "ObBookChunk"
              WHERE symbol=${f.symbol} AND exchange=${f.exchange} AND t>now()-interval '2 minutes' AND "lastT">now()-interval '1 minute') AS last_min,
            (SELECT count(*)::int FROM "ObSnapshot"
              WHERE symbol = ${f.symbol} AND exchange = ${f.exchange}
                AND t > now() - interval '1 hour') +
            (SELECT coalesce(sum(levels),0)::int FROM "ObBookChunk"
              WHERE symbol=${f.symbol} AND exchange=${f.exchange} AND t>now()-interval '1 hour') AS last_hour,
            greatest((SELECT max(t) FROM "ObSnapshot"
              WHERE symbol = ${f.symbol} AND exchange = ${f.exchange}),
              (SELECT t FROM "ObLatestBook" WHERE symbol=${f.symbol} AND exchange=${f.exchange})) AS last_t
        `
          .then((r) => ({ f, row: r[0] })),
      ),
    );
    const feeds: FeedRow[] = [];
    for (const { f, row } of feedRows) {
      const tot = totals.get(`${f.symbol}|${f.exchange}`);
      feeds.push({
        symbol: f.symbol,
        exchange: f.exchange,
        total: tot?.total ?? 0,
        last_min: row?.last_min ?? 0,
        last_hour: row?.last_hour ?? 0,
        last_t: row?.last_t ?? null,
        oldest_t: tot?.oldest ?? null,
      });
    }

    // Скорость наполнения за час: по каждому фиду через индекс, агрегация по
    // биржам — в JS (строк «минута × биржа» максимум 60 × фиды). Параллельно.
    const seriesMaps = await Promise.all(
      feedList.map((f) =>
        prisma
          .$queryRaw<{ minute: Date; c: number }[]>`
            SELECT date_trunc('minute', t) AS minute, count(*)::int AS c
            FROM "ObSnapshot"
            WHERE symbol = ${f.symbol} AND exchange = ${f.exchange}
              AND t > now() - interval '60 minutes'
            GROUP BY minute
            UNION ALL
            SELECT date_trunc('minute', t) AS minute, sum(levels)::int AS c
            FROM "ObBookChunk"
            WHERE symbol=${f.symbol} AND exchange=${f.exchange} AND t>now()-interval '60 minutes'
            GROUP BY minute
          `
          .then((rows) => ({ exchange: f.exchange, rows })),
      ),
    );
    const seriesMap = new Map<string, SeriesRow>();
    for (const { exchange, rows } of seriesMaps) {
      for (const r of rows) {
        const key = `${exchange}|${r.minute.getTime()}`;
        const cur = seriesMap.get(key);
        if (cur) cur.c += r.c;
        else seriesMap.set(key, { exchange, minute: r.minute, c: r.c });
      }
    }
    const series = [...seriesMap.values()].sort(
      (a, b) => a.minute.getTime() - b.minute.getTime(),
    );

    // Сопутствующие потоки: max(t)/строк-за-минуту — точечно на фид, параллельно
    // по таблицам и фидам.
    const tableStats: HeavyStats["tableStats"] = await Promise.all(
      (["ObTrade", "ObFootprint", "ObBigTrade"] as const).map(async (tbl) => {
        const tblRows = await Promise.all(
          feedList.map((f) =>
            prisma
              .$queryRawUnsafe<{ last_min: number; last_t: Date | null }[]>(
                // max(t) ограничен сутками: без границы запрос обходит ВСЕ
                // дневные партиции таблицы, а показывает он «когда последний
                // раз писали». Молчание дольше суток и отсутствие данных для
                // админки — одно и то же, зато скан упирается в одну партицию.
                `SELECT
                   (SELECT count(*)::int FROM "${tbl}"
                     WHERE symbol = $1 AND exchange = $2 AND t > now() - interval '1 minute') AS last_min,
                   (SELECT max(t) FROM "${tbl}"
                     WHERE symbol = $1 AND exchange = $2
                       AND t > now() - interval '24 hours') AS last_t`,
                f.symbol,
                f.exchange,
              )
              .then((r) => r[0]),
          ),
        );
        let lastMin = 0;
        let lastT: Date | null = null;
        for (const row of tblRows) {
          lastMin += row?.last_min ?? 0;
          if (row?.last_t && (!lastT || row.last_t > lastT)) lastT = row.last_t;
        }
        return { tbl, last_min: lastMin, last_t: lastT };
      }),
    );

    // У глубины bucket — начало уже закрытой минуты. Берём последний
    // доступный бакет по PK для каждого рынка, не сканируя всю историю.
    const minute = closedDepthMinute(Date.now());
    const depth = await prisma.$queryRaw<{ bucket: Date }[]>`
      SELECT recent.bucket
      FROM unnest(${[...SYMBOLS]}::text[]) AS s(symbol)
      CROSS JOIN unnest(${[...EXCHANGES]}::text[]) AS e(exchange)
      CROSS JOIN LATERAL (
        SELECT d.bucket FROM "ObDepthMinute" d
        WHERE d.symbol = s.symbol AND d.exchange = e.exchange AND d.bucket <= ${new Date(minute)}
        ORDER BY d.bucket DESC LIMIT 1
      ) recent
    `;
    tableStats.push({
      tbl: "ObDepthMinute",
      last_min: depth.filter(r => r.bucket.getTime() === minute).length,
      last_t: depth.length ? new Date(Math.max(...depth.map(r => r.bucket.getTime())) + MINUTE) : null,
    });

    const collector = await fetchCollectorMetrics();

    // Свечи (ObCandle) сюда не входят — они больше не чистятся автоматически,
    // только вручную из /api/admin/collector/purge-candles.
    const colData = (collector.ok ? collector.data : undefined) as
      | { retentionDays: number; tradeRetentionDays: number }
      | undefined;
    let retentionAges: RetentionAges = { snapshot: null, trade: null };
    if (colData) {
      const [snapshotCleanup, tradeCleanup, footprintCleanup, bigTradeCleanup] = await Promise.all([
        nextPartitionCleanup("ObSnapshot", colData.retentionDays),
        nextPartitionCleanup("ObTrade", colData.tradeRetentionDays),
        nextPartitionCleanup("ObFootprint", colData.tradeRetentionDays),
        nextPartitionCleanup("ObBigTrade", colData.tradeRetentionDays),
      ]);
      // "trade"-категория дропается из трёх таблиц одновременно (общий
      // tradeRetentionDays) — показываем ту, что дропнется раньше всех.
      const tradeCandidates = [tradeCleanup, footprintCleanup, bigTradeCleanup].filter(
        (c): c is { oldestT: string; cleanupInMs: number } => c !== null,
      );
      const trade = tradeCandidates.length
        ? tradeCandidates.reduce((a, b) => (a.cleanupInMs < b.cleanupInMs ? a : b))
        : null;
      retentionAges = { snapshot: snapshotCleanup, trade };
    }

    const data: HeavyStats = { feeds, series, tableStats, collector, retentionAges };
    heavyCache = { at: Date.now(), data };
    return data;
  })().finally(() => {
    heavyInflight = null;
  });
  return heavyInflight;
}

export async function GET(req: Request) {
  const session = await getAdminSession();
  if (!session) return notFound();

  const url = new URL(req.url);
  const previewSymbol = url.searchParams.get("symbol");
  const previewExchange = url.searchParams.get("exchange");

  try {
    const { feeds, series, tableStats, collector, retentionAges } = await getHeavyStats();

    // Live-превью: последний снимок выбранного (или первого) фида.
    let preview: { symbol: string; exchange: string; t: Date | null; bins: PreviewRow[] } | null = null;
    const target = previewSymbol && previewExchange
      ? { symbol: previewSymbol, exchange: previewExchange }
      : feeds[0]
        ? { symbol: feeds[0].symbol, exchange: feeds[0].exchange }
        : null;
    if (target) {
      // Последний снимок — из ObLatestBook: одна строка на (symbol, exchange),
      // коллектор регулярно обновляет её. Раньше здесь было два
      // прохода по сырому ObSnapshot (коррелированный max(t) внутри выборки
      // плюс отдельный max(t) рядом), и оба шли МИМО кэша тяжёлой части —
      // то есть на каждый опрос админки, а не раз в 10 секунд.
      const book = await prisma.obLatestBook.findUnique({
        where: { symbol_exchange: { symbol: target.symbol, exchange: target.exchange } },
        select: { t: true, levels: true },
      });
      const levels = (book?.levels ?? []) as unknown as
        { price: number; bidVol: number; askVol: number }[];
      const bins: PreviewRow[] = levels
        .map((l) => ({ price: l.price, bidVol: l.bidVol, askVol: l.askVol }))
        .sort((a, b) => a.price - b.price);
      preview = { symbol: target.symbol, exchange: target.exchange, t: book?.t ?? null, bins };
    }

    return NextResponse.json({ now: new Date().toISOString(), feeds, series, tableStats, collector, preview, retentionAges });
  } catch (err) {
    return serverError((err as Error).message);
  }
}
