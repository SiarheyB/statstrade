"use client";

import { useEffect, useRef, useState } from "react";
import { TrendingUp, TrendingDown, ChevronDown, ChevronUp, Download, Smartphone } from "lucide-react";
import clsx from "clsx";
import { ChartRuler } from "@/components/ChartRuler";
import type { PerimetrPlatform } from "@/lib/perimetrFiles";
import { useI18n } from "@/lib/i18n/provider";
import { levelTypeLabel, signalLabel, directionLabel } from "@/lib/recommendations/labels";
import { falseBreakoutBudget, returnMoveBudget, todayProgress, type MoveFeasibility } from "@/lib/recommendations/atrBudget";
import { fmtDate, fmtPrice, fmtTime, numLocale } from "@/lib/format";
import LevelAlertBell, { type LevelAlert } from "@/components/LevelAlertBell";

// lucide-react "Apple" рисует яблоко-фрукт, а не логотип Apple — свой инлайн-SVG
// (надкушенное яблоко) для кнопки скачивания macOS-версии.
function AppleLogo({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 384 512" fill="currentColor" aria-hidden="true">
      <path d="M318.7 268.7c-.2-36.7 16.4-64.4 50-84.8-18.8-26.9-47.2-41.7-84.7-44.6-35.5-2.8-74.3 20.7-88.5 20.7-15 0-49.4-19.7-76.4-19.7C63.3 141 4 184.8 4 273.5q0 39.3 14.4 81.2c12.8 36.7 59 126.7 107.2 125.2 25.2-.6 43-17.9 75.8-17.9 31.8 0 48.3 17.9 76.4 17.9 48.6-.7 90.4-82.5 102.6-119.3-65.2-30.7-61.7-90-61.7-91.9zm-56.6-164.2c27.3-32.4 24.8-61.9 24-72.5-24.1 1.4-52 16.4-67.9 34.9-17.5 19.8-27.8 44.3-25.6 71.9 26.1 2 49.9-11.4 69.5-34.3z"/>
    </svg>
  );
}

// Компактная запись $-объёма (1 234 567 → "$1.23M") — своя, а не fmtNumSmart:
// нужна короткая форма, не тысячи с разделителями. Значение уже в долларах
// (объём в базовом активе × цена закрытия, см. recompute.ts).
function fmtVolume(v: number): string {
  if (!Number.isFinite(v)) return "—";
  return "$" + new Intl.NumberFormat(numLocale(), { notation: "compact", maximumFractionDigits: 2 }).format(v);
}

// Величины «в цене» (ATR, размах бара) — короткий формат: fmtPrice для
// дорогих инструментов даёт пять знаков после запятой (37.86760), и в тексте
// это читается как шум. Для копеечной крипты знаки, наоборот, нужны — там
// остаётся fmtPrice.
function fmtAtrPrice(v: number): string {
  if (!Number.isFinite(v)) return "—";
  return v >= 1 ? v.toLocaleString(numLocale(), { maximumFractionDigits: 2 }) : fmtPrice(v);
}

// Светофор ликвидности по дневному объёму: <10M — тонко (красный),
// 10–20M — средне (жёлтый), >20M — комфортно для входа (зелёный).
function volumeClass(v: number): string {
  if (!Number.isFinite(v)) return "text-faint";
  if (v < 10_000_000) return "text-loss";
  if (v <= 20_000_000) return "text-warn";
  return "text-profit";
}

type Bias = "breakout" | "false_breakout" | "false_breakout_2b";
type Direction = "long" | "short";

// Метрики качества добавлялись в разное время, поэтому у старых записей часть
// полей отсутствует — тип это отражает, чтобы карточка не падала на undefined.
type Quality = {
  crossings?: number | null;
  falseBreakouts?: number | null;
  deepestFalseBreakoutAtr?: number | null;
  lastBarPierceAtr?: number | null;
  contamination?: number | null;
  runwayAtr?: number | null;
  closeDistanceAtr?: number | null;
  approachGapAtr?: number | null;
};

// Число или null — «поля нет / оно битое», чип с ним просто не рисуем.
function num(v: number | null | undefined): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

type LevelSetup = {
  id: string;
  symbol: string;
  levelPrice: number;
  levelType: string;
  strength: number;
  distanceAtr: number;
  /** Только у ЛП2Б: обратный путь за уровень, в ATR. */
  returnMoveAtr?: number | null;
  bias: Bias;
  direction: Direction;
  signals: { for: string[]; against: string[] };
  quality: Quality;
  atr: number;
  currentPrice: number;
  /** БСУ — бар, сформировавший уровень. */
  bsuAt: string;
  /** Последний ЗАКРЫТЫЙ день, по который считался анализ. */
  candlesTo: string;
  /** $-объём (объём в базовом активе × цена закрытия) последнего закрытого дневного бара. */
  lastVolume: number | null;
};

// Короткая сводка «почему этот уровень чистый» — те самые условия, по которым
// сетап прошёл отбор (см. src/lib/recommendations/quality.ts). Каждый чип —
// цифра в единицах ATR, которая сама по себе непонятна без контекста, поэтому
// рядом с числом в скобках дублируем его в реальной цене, а по наведению
// показываем всплывающую подсказку с объяснением метрики и порога отбора.
function QualityChips({ q, atr, bias }: { q: Quality | null | undefined; atr: number; bias: Bias }) {
  const en = useI18n().locale === "en";
  // Строки, записанные до появления метрик качества, приходят без quality —
  // карточка должна просто обойтись без чипов, а не падать.
  if (!q) return null;
  const runwayAtr = num(q.runwayAtr);
  const runwayInfinite = runwayAtr === null;
  const runway = runwayInfinite ? "∞" : runwayAtr.toFixed(1);
  const closeDistanceAtr = num(q.closeDistanceAtr);
  const approachGapAtr = num(q.approachGapAtr);
  const crossings = num(q.crossings);
  const falseBreakouts = num(q.falseBreakouts);
  const deepestAtr = num(q.deepestFalseBreakoutAtr);
  // Прокол вчерашнего бара в falseBreakouts не входит (те считаются по истории
  // без последнего бара), поэтому без отдельной ветки чип написал бы «ложных
  // пробоев не было» ровно в тот день, когда прокол и случился.
  const lastBarPierceAtr = num(q.lastBarPierceAtr);
  const contamination = num(q.contamination);

  // Требование к подходу у пробоя и ЛП противоположное: пробою нужно
  // закрытие ВПЛОТНУЮ к уровню, а ЛП — наоборот, чтобы вчера цена остановилась
  // ДАЛЕКО (на целый ATR), и весь путь до уровня + прокол + возврат сделал
  // сегодняшний бар. Поэтому первый чип и его подсказка зависят от bias.
  const approachChip: { text: string; tooltip: string } | null =
    bias === "false_breakout_2b" ? null : bias === "breakout"
      ? closeDistanceAtr === null
        ? null
        : {
            text: en ? `close ${closeDistanceAtr.toFixed(2)}×ATR from the level (${fmtPrice(closeDistanceAtr * atr)})` : `закрытие в ${closeDistanceAtr.toFixed(2)}×ATR от уровня (${fmtPrice(closeDistanceAtr * atr)})`,
            tooltip:
              en ? `ATR is the average daily range, here ${fmtPrice(atr)}. The last completed daily candle closed ${closeDistanceAtr.toFixed(2)}×ATR (about ${fmtPrice(closeDistanceAtr * atr)}) from the level. The usual limit is 0.25×ATR, or 0.5×ATR for a local pivot.` : `ATR — средний дневной диапазон цены инструмента (здесь ${fmtPrice(atr)}), его «естественный шаг». ` +
              `Последний закрытый день закрылся в ${closeDistanceAtr.toFixed(2)} такого шага от уровня — то есть ` +
              `примерно на ${fmtPrice(closeDistanceAtr * atr)} по цене. Чем ближе к нулю, тем плотнее подошли к уровню. ` +
              `Обычный предел — 0.25×ATR, для локальной опоры — 0.5×ATR.`,
          }
      : approachGapAtr === null
        ? null
        : {
            text: en ? `yesterday’s gap to the level ${approachGapAtr.toFixed(2)}×ATR (${fmtPrice(approachGapAtr * atr)})` : `вчера не дошли ${approachGapAtr.toFixed(2)}×ATR до уровня (${fmtPrice(approachGapAtr * atr)})`,
            tooltip:
              en ? `ATR is the average daily range, here ${fmtPrice(atr)}. For a false breakout, price needs room to accelerate. Today’s bar must cover yesterday’s gap of ${approachGapAtr.toFixed(2)}×ATR (about ${fmtPrice(approachGapAtr * atr)}), cross the level and move back. The minimum gap is 1×ATR.` : `ATR — средний дневной диапазон цены инструмента (здесь ${fmtPrice(atr)}), его «естественный шаг». ` +
              `Для ложного пробоя нужно, чтобы вчера бар остановился ДАЛЕКО от уровня — тогда сегодняшнему бару ` +
              `придётся пройти весь этот путь, проколоть уровень и вернуться обратно за один день. Сейчас разрыв — ` +
              `${approachGapAtr.toFixed(2)}×ATR (≈${fmtPrice(approachGapAtr * atr)}). Чем больше, тем чище разгон. ` +
              `В подборку попадают только уровни с разрывом не меньше 1×ATR.`,
          };

  const chips: ({ text: string; tooltip: string } | null)[] = [
    approachChip,
    crossings === null
      ? null
      : {
          text: crossings === 0 ? (en ? "no repeated crossings" : "без запилов") : (en ? `crossings: ${crossings}` : `запилов: ${crossings}`),
          tooltip:
            en ? "A crossing occurs when the close switches sides of the level. Repeated crossings over the last 60 days suggest the level is weak. At most one is allowed." : "Запил — сколько раз за последние ~60 дней закрытие цены перекладывалось то выше, то ниже уровня. " +
            "Много перекладок значит рынок не уважает уровень, а пилит его туда-сюда. Допускается не больше одной.",
        },
    falseBreakouts === null
      ? null
      : {
          text:
            lastBarPierceAtr !== null && lastBarPierceAtr > 0
              ? (en ? `yesterday’s penetration ${lastBarPierceAtr.toFixed(2)}×ATR` : `прокол вчера ${lastBarPierceAtr.toFixed(2)}×ATR`)
              : falseBreakouts === 0
                ? (en ? "no false breakouts" : "ложных пробоев не было")
                : deepestAtr === null
                  ? (en ? `false breakouts: ${falseBreakouts}` : `${falseBreakouts} ЛП`)
                  : (en ? `false breakouts: ${falseBreakouts}, depth ${deepestAtr.toFixed(2)}×ATR` : `${falseBreakouts} ЛП, глубина ${deepestAtr.toFixed(2)}×ATR`),
          tooltip:
            en ? "In a false breakout, price crosses the level but closes back on the original side. Depth measures the distance beyond the level in ATR. A deep move may already have triggered nearby stops. Yesterday’s penetration is shown separately because the level has yet to hold for another day." : "Ложный пробой (ЛП) — бар, чей хай/лоу проколол уровень, но закрытие вернулось обратно. Глубина — на " +
            "сколько ATR цена успела уйти за уровень при проколе. Глубокий прокол значит, что стопы за уровнем уже " +
            "сняты, и энергии для настоящего пробоя может не хватить. Прокол на вчерашнем баре показывается отдельно: " +
            "после него ещё не было ни одного дня, который бы уровень удержал.",
        },
    contamination === null || bias === "false_breakout_2b"
      ? null
      : {
          text: en ? `trading beyond the level (${Math.round(contamination * 100)}%)` : `за уровнем чисто (${Math.round(contamination * 100)}%)`,
          tooltip:
            en ? `Price traded in the area up to 1×ATR beyond the level on ${Math.round(contamination * 100)}% of the last 120 days. Less activity leaves more room for a breakout. The limit is 10%.` : `Заражённость — доля дней за последние ~120, когда цена уже торговалась в зоне сразу за уровнем (ширина ` +
            `зоны — 1×ATR). Сейчас ${Math.round(contamination * 100)}% — там уже «топтались»; чем меньше, тем чище ` +
            `пробойная плоскость впереди. Порог отбора — не больше 10%.`,
        },
    bias === "false_breakout_2b" ? null : {
      text: en ? `room to move ${runway}×ATR` : `запас хода ${runway}×ATR`,
      tooltip: runwayInfinite
        ? (en ? "No further significant level was found in the direction of the move." : "Запас хода — расстояние от уровня до ближайшего следующего значимого уровня в направлении движения. " +
          "Впереди значимых уровней не нашлось — запас хода ничем не ограничен.")
        : (en ? `The nearest significant level in the direction of the move is ${runway}×ATR (about ${fmtPrice(Number(runway) * atr)}) away.` : `Запас хода — расстояние от уровня до ближайшего следующего значимого уровня в направлении движения, в ` +
          `шагах ATR. Здесь ${runway}×ATR (≈${fmtPrice(Number(runway) * atr)}) — на столько цена сможет пройти, ` +
          `прежде чем упрётся в следующее препятствие.`),
    },
  ];
  return (
    <div className="flex flex-wrap gap-1.5">
      {chips.filter((c) => c !== null).map((c) => (
        <span key={c.text} className="relative group">
          <span className="cursor-help rounded-md bg-surface-2 px-1.5 py-0.5 text-[11px] text-muted underline decoration-dotted decoration-faint underline-offset-2">
            {c.text}
          </span>
          <span className="pointer-events-none absolute left-0 top-full z-30 mt-1 hidden w-64 whitespace-normal rounded-md border border-border bg-bg px-2.5 py-1.5 text-xs text-fg shadow-lg group-hover:block">
            {c.tooltip}
          </span>
        </span>
      ))}
    </div>
  );
}

/**
 * Подсказка при наведении для цифр в свёрнутой шапке карточки. Шапка — это
 * кнопка раскрытия, поэтому внутри только неинтерактивные span: подсказка
 * живёт на чистом CSS (group-hover), клик по ней всё так же раскрывает
 * карточку и ничего не перехватывает.
 */
function Hint({ text, children, className }: { text: string; children: React.ReactNode; className?: string }) {
  return (
    <span className="group/hint inline-block">
      <span className={clsx("cursor-help underline decoration-dotted decoration-faint underline-offset-2", className)}>
        {children}
      </span>
      {/* Растягивается по СТРОКЕ карточки (ближайший relative-предок), а не по
          самому слову: привязка к слову уводила подсказку за правый край
          экрана — на мобильной ширине так вылезала половина из них. */}
      <span className="pointer-events-none absolute left-0 right-0 top-full z-40 mt-1 hidden max-w-md whitespace-normal rounded-md border border-border bg-bg px-2.5 py-1.5 text-xs font-normal text-fg shadow-lg group-hover/hint:block">
        {text}
      </span>
    </span>
  );
}

type Candle = { t: number; o: number; h: number; l: number; c: number; v?: number };

type FeatureValue = { enabled: boolean };

const BIAS_FILTERS: { key: Bias | "all"; label: string; en: string }[] = [
  { key: "all", label: "Все сетапы", en: "All setups" },
  { key: "breakout", label: "Пробой", en: "Breakout" },
  { key: "false_breakout", label: "Ложный пробой", en: "False breakout" },
  { key: "false_breakout_2b", label: "ЛП2Б", en: "Two-bar false breakout" },
];

const DIRECTION_FILTERS: { key: Direction | "all"; label: string; en: string }[] = [
  { key: "all", label: "Оба направления", en: "Both directions" },
  { key: "long", label: "Лонг", en: "Long" },
  { key: "short", label: "Шорт", en: "Short" },
];

// Число сетапов под фильтром — приглушённое, чтобы не спорить с подписью
// кнопки. Табличные цифры: счётчики не должны прыгать по ширине при смене
// фильтра.
function FilterCount({ value, active }: { value: number; active: boolean }) {
  return <span className={clsx("tabular-nums", active ? "text-accent/70" : "text-faint")}>{value}</span>;
}

function biasLabel(bias: Bias, en: boolean): string {
  const match = BIAS_FILTERS.find((item) => item.key === bias);
  return match ? (en ? match.en : match.label) : bias;
}

// Цвет бейджа — по направлению сделки (лонг зелёный / шорт красный), а не по
// типу сетапа: направление — то, что трейдеру нужно считать с карточки первым.
function BiasBadge({ bias, direction }: { bias: Bias; direction: Direction }) {
  const en = useI18n().locale === "en";
  const long = direction === "long";
  const Icon = long ? TrendingUp : TrendingDown;
  return (
    <span
      className={clsx(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium",
        long ? "bg-profit/15 text-profit" : "bg-loss/15 text-loss",
      )}
    >
      <Icon size={12} />
      {biasLabel(bias, en)} · {directionLabel(direction, en)}
    </span>
  );
}

const DAY_MS = 86_400_000;

/**
 * Дневной график вокруг уровня.
 *
 * Отдельно помечены два бара, без которых картинка вводит в заблуждение:
 *  - БСУ (бар, сформировавший уровень) — стрелкой со стороны уровня;
 *  - сегодняшний НЕЗАКРЫТЫЙ бар — он в анализе не участвовал (считали по
 *    последнему закрытому дню), поэтому отделён вертикальной чертой и
 *    приглушён: иначе кажется, что сетап уже противоречит графику.
 *
 * Высота задана явно (h-72 вместо прежних h-36): при низкой картинке свечи
 * плющились и паранормальный бар — тот самый, что образует сильный уровень, —
 * не читался на фоне остальных.
 */
// Компактная дата для подписей оси X — та же локаль/раскладка, что и fmtDate
// (день.месяц.год), но без года: на оси из 6-8 подписей год был бы лишним
// шумом, а дублирование поперёк всех тиков — избыточно.
function shortDate(t: number): string {
  return fmtDate(t).slice(0, 5);
}

function LevelSnapshot({
  candles,
  levelPrice,
  bsuAt,
  analysedTo,
  levelAbovePrice,
}: {
  candles: Candle[];
  levelPrice: number;
  bsuAt: number;
  analysedTo: number;
  levelAbovePrice: boolean;
}) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const { locale = "ru" } = useI18n();
  const en = locale === "en";
  const [hover, setHover] = useState<{ index: number; y: number } | null>(null);
  if (candles.length === 0) return null;

  const width = 680;
  const height = 320;
  const padTop = 10;
  const padBottom = 22;
  const padRight = 56;
  const chartW = width - padRight;
  const plotH = height - padTop - padBottom;

  const lo = Math.min(...candles.map((c) => c.l), levelPrice);
  const hi = Math.max(...candles.map((c) => c.h), levelPrice);
  const span = hi - lo || 1;
  const barW = chartW / candles.length;
  const y = (price: number) => padTop + (1 - (price - lo) / span) * plotH;
  const priceAtY = (yPix: number) => lo + (1 - (yPix - padTop) / plotH) * span;
  const levelY = y(levelPrice);

  const hoveredCandle = hover ? candles[hover.index] : null;
  // Без наведения шапка показывает последний закрытый бар — как на обычных
  // терминалах, где OHLC в углу всегда что-то показывает, а не пропадает.
  const lastClosed = [...candles].reverse().find((c) => c.t <= analysedTo) ?? candles[candles.length - 1];
  const headerCandle = hoveredCandle ?? lastClosed;

  function handleMove(e: React.MouseEvent<SVGSVGElement>) {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return;
    const svgX = ((e.clientX - rect.left) / rect.width) * width;
    const svgY = ((e.clientY - rect.top) / rect.height) * height;
    const index = Math.min(Math.max(Math.floor(svgX / barW), 0), candles.length - 1);
    setHover({ index, y: Math.min(Math.max(svgY, padTop), height - padBottom) });
  }

  // Бар считаем «тем самым», если он попадает в те же сутки, что и БСУ.
  const bsuIndex = candles.findIndex((c) => Math.abs(c.t - bsuAt) < DAY_MS / 2);
  // Уровень выше цены — стрелка над баром, иначе под ним. Сторону берём из
  // самого сетапа, а не из последнего бара графика: там сегодняшний живой
  // бар, и стрелка прыгала бы вслед за внутридневным движением.
  const arrowAbove = levelAbovePrice;

  const PRICE_TICKS = 5;
  const priceTicks = Array.from({ length: PRICE_TICKS }, (_, i) => lo + (span * i) / (PRICE_TICKS - 1));

  const DATE_TICKS = Math.min(7, candles.length);
  const dateTickIndices = Array.from(
    new Set(Array.from({ length: DATE_TICKS }, (_, i) => Math.round((i * (candles.length - 1)) / (DATE_TICKS - 1)))),
  );

  return (
    <div className="relative">
      <div className="mb-1 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-xs">
        <span className={headerCandle.c >= headerCandle.o ? "text-profit" : "text-loss"}>
          O {fmtPrice(headerCandle.o)} H {fmtPrice(headerCandle.h)} L {fmtPrice(headerCandle.l)} C{" "}
          {fmtPrice(headerCandle.c)}
        </span>
        <span className="text-faint">{fmtDate(headerCandle.t)}</span>
      </div>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-72"
        preserveAspectRatio="none"
        role="img"
        aria-label={en ? "Daily chart around the level" : "Дневной график вокруг уровня"}
        onMouseMove={handleMove}
        onMouseLeave={() => setHover(null)}
      >
        {/* Сетка и подписи цены справа */}
        {priceTicks.map((p) => (
          <g key={p}>
            <line x1={0} x2={chartW} y1={y(p)} y2={y(p)} stroke="var(--color-border)" strokeWidth={1} opacity={0.4} />
            <text x={chartW + 6} y={y(p) + 3} fontSize={10} fill="var(--color-muted)">
              {fmtPrice(p)}
            </text>
          </g>
        ))}

        {/* Подписи дат снизу */}
        {dateTickIndices.map((i) => (
          <text
            key={i}
            x={i * barW + barW / 2}
            y={height - 6}
            fontSize={10}
            textAnchor="middle"
            fill="var(--color-muted)"
          >
            {shortDate(candles[i].t)}
          </text>
        ))}

        <line x1={0} x2={chartW} y1={levelY} y2={levelY} stroke="var(--color-accent)" strokeWidth={1} strokeDasharray="4 3" />

        {candles.map((c, i) => {
          const x = i * barW + barW / 2;
          const up = c.c >= c.o;
          const color = up ? "var(--color-profit)" : "var(--color-loss)";
          // Бары новее последнего проанализированного — сегодняшний живой бар.
          const unclosed = c.t > analysedTo;
          return (
            <g key={c.t} opacity={unclosed ? 0.45 : 1}>
              <line x1={x} x2={x} y1={y(c.h)} y2={y(c.l)} stroke={color} strokeWidth={1} />
              <line
                x1={x}
                x2={x}
                y1={y(c.o)}
                y2={y(c.c)}
                stroke={color}
                strokeWidth={Math.max(2, barW * 0.6)}
                strokeDasharray={unclosed ? "3 2" : undefined}
              />
            </g>
          );
        })}

        {/* Граница между проанализированной историей и текущим днём */}
        {(() => {
          const firstUnclosed = candles.findIndex((c) => c.t > analysedTo);
          if (firstUnclosed <= 0) return null;
          const x = firstUnclosed * barW;
          return (
            <line x1={x} x2={x} y1={padTop} y2={height - padBottom} stroke="var(--color-border)" strokeWidth={1} strokeDasharray="2 3" />
          );
        })()}

        {/* Стрелка на БСУ */}
        {bsuIndex >= 0 &&
          (() => {
            const x = bsuIndex * barW + barW / 2;
            const tip = arrowAbove ? y(candles[bsuIndex].h) - 4 : y(candles[bsuIndex].l) + 4;
            const tail = arrowAbove ? tip - 14 : tip + 14;
            const head = arrowAbove
              ? `${x},${tip} ${x - 4},${tip - 6} ${x + 4},${tip - 6}`
              : `${x},${tip} ${x - 4},${tip + 6} ${x + 4},${tip + 6}`;
            return (
              <g>
                <line x1={x} x2={x} y1={tail} y2={tip} stroke="var(--color-accent)" strokeWidth={1.5} />
                <polygon points={head} fill="var(--color-accent)" />
                <text
                  x={Math.min(Math.max(x, 16), chartW - 16)}
                  y={arrowAbove ? tail - 4 : tail + 11}
                  textAnchor="middle"
                  fontSize={11}
                  fill="var(--color-accent)"
                >
                  {en ? "Origin" : "БСУ"}
                </text>
              </g>
            );
          })()}

        {/* Перекрестье */}
        {hover &&
          (() => {
            const x = hover.index * barW + barW / 2;
            return (
              <g pointerEvents="none">
                <line
                  x1={x}
                  x2={x}
                  y1={padTop}
                  y2={height - padBottom}
                  stroke="var(--color-muted)"
                  strokeWidth={1}
                  strokeDasharray="3 3"
                />
                <line
                  x1={0}
                  x2={chartW}
                  y1={hover.y}
                  y2={hover.y}
                  stroke="var(--color-muted)"
                  strokeWidth={1}
                  strokeDasharray="3 3"
                />
                <rect x={chartW} y={hover.y - 8} width={padRight} height={16} fill="var(--color-surface-2)" />
                <text x={chartW + 6} y={hover.y + 3} fontSize={10} fill="var(--color-fg)">
                  {fmtPrice(priceAtY(hover.y))}
                </text>
                <rect
                  x={Math.min(Math.max(x - 22, 0), chartW - 44)}
                  y={height - padBottom}
                  width={44}
                  height={padBottom - 2}
                  fill="var(--color-surface-2)"
                />
                <text
                  x={Math.min(Math.max(x, 22), chartW - 22)}
                  y={height - 6}
                  fontSize={10}
                  textAnchor="middle"
                  fill="var(--color-fg)"
                >
                  {shortDate(candles[hover.index].t)}
                </text>
              </g>
            );
          })()}
      </svg>
      <div className="absolute inset-x-0 bottom-0 h-72 pointer-events-none">
        <ChartRuler key={bsuAt} target={svgRef} locale={locale} onStart={() => setHover(null)}
          plot={{
            bars: candles, width, height, left: 0, right: chartW, top: padTop, bottom: height - padBottom,
            min: lo, max: lo + span, x: i => (i + 0.5) * barW,
          }}/>
      </div>
    </div>
  );
}

// Цвет и вердикт по требуемому дневному ходу: до 1 ATR — рядовой день,
// до 2 — редкий, дальше — почти не встречается (статистика из конспекта,
// см. DAY_MOVE_ODDS).
// Числа сетапа новичку ничего не говорят в виде «1.43×ATR»: непонятно ни от
// чего процент, ни много это или мало. Поэтому везде рядом идёт та же
// величина словами — «1.43 дневного хода» — и в цене инструмента, а ×ATR
// остаётся короткой подписью для тех, кто привык считать в ATR.
function atrWords(atrTimes: number, en: boolean): string {
  // Меньше одного хода понятнее в процентах («44% дневного хода»), больше —
  // в самих ходах («2.08 дневного хода»): проценты за сотню уже не читаются.
  if (!Number.isFinite(atrTimes)) return "—";
  return atrTimes < 1
    ? (en ? `${Math.round(atrTimes * 100)}% of the daily range` : `${Math.round(atrTimes * 100)}% дневного хода`)
    : (en ? `${atrTimes.toFixed(2)} times the daily range` : `${atrTimes.toFixed(2)} дневного хода`);
}

/** «8 дней из 10» вместо «80% дней» — так частота читается без пересчёта. */
function oddsWords(share: number, en: boolean): string {
  if (!Number.isFinite(share) || share <= 0) return en ? "almost never" : "почти никогда";
  if (share >= 0.5) return en ? `${Math.round(share * 10)} days out of 10` : `${Math.round(share * 10)} дней из 10`;
  return en ? `1 day in ${Math.max(2, Math.round(1 / share))}` : `1 день из ${Math.max(2, Math.round(1 / share))}`;
}

const FEASIBILITY: Record<MoveFeasibility, { text: string; bar: string; note: string; english: string }> = {
  routine: { text: "text-profit", bar: "bg-profit", note: "обычный дневной ход", english: "typical daily move" },
  stretch: { text: "text-warn", bar: "bg-warn", note: "ход больше обычного", english: "larger than usual" },
  unlikely: { text: "text-loss", bar: "bg-loss", note: "ход, который бывает редко", english: "rare move" },
};

function feasibilityNote(tone: MoveFeasibility, en: boolean): string {
  return en ? FEASIBILITY[tone].english : FEASIBILITY[tone].note;
}

// Линейка дневного хода: 0..3 ATR с засечками на каждом ATR. Заполнение —
// сколько нужно пройти сегодня; отдельной меткой показан ход, уже сделанный
// текущим баром, чтобы «нужно» и «уже прошли» читались на одной шкале.
function AtrRuler({ needAtr, doneAtr, tone }: { needAtr: number; doneAtr?: number; tone: MoveFeasibility }) {
  const en = useI18n().locale === "en";
  const MAX = 3;
  const pct = (v: number) => Math.min(100, Math.max(0, (v / MAX) * 100));
  return (
    <div className="mt-2">
      <div className="relative h-2 rounded-full bg-surface-2">
        <div
          className={clsx("absolute inset-y-0 left-0 rounded-full", FEASIBILITY[tone].bar)}
          style={{ width: `${pct(needAtr)}%` }}
        />
        {[1, 2].map((tick) => (
          <div key={tick} className="absolute inset-y-0 w-px bg-bg/70" style={{ left: `${pct(tick)}%` }} />
        ))}
        {doneAtr != null && doneAtr > 0 && (
          <div
            className="absolute -top-1 h-4 w-0.5 rounded bg-fg"
            style={{ left: `${pct(doneAtr)}%` }}
            title={en ? `moved ${doneAtr.toFixed(2)}×ATR today` : `сегодня уже пройдено ${doneAtr.toFixed(2)}×ATR`}
          />
        )}
      </div>
      {/* Подписи позиционируются по тем же долям, что и засечки: при
          justify-between «1×ATR» и «2×ATR» вставали по краям своих третей и
          не совпадали с делениями, из-за чего шкала читалась неверно. */}
      <div className="relative mt-1 h-3 text-[10px] text-faint">
        {[0, 1, 2, 3].map((tick) => (
          <span
            key={tick}
            // Крайние подписи прижимаем к границам трека, а не центрируем по
            // ним: иначе половина «0» и «3×» вылезает за шкалу.
            className={clsx("absolute whitespace-nowrap", tick !== 0 && tick !== 3 && "-translate-x-1/2")}
            style={tick === 3 ? { right: 0 } : { left: `${pct(tick)}%` }}
          >
            {tick === 0 ? "0" : `${tick}×`}
          </span>
        ))}
      </div>
      {doneAtr != null && doneAtr > 0 && (
        <div className="mt-0.5 text-[10px] text-faint">
          <span className="mr-1 inline-block h-2 w-0.5 translate-y-[1px] rounded bg-fg" />
          {en ? "moved today" : "сегодня пройдено"} {doneAtr.toFixed(2)}×ATR
        </div>
      )}
    </div>
  );
}

/**
 * «Ход инструмента» — блок, который переводит цифры в ATR на человеческий
 * язык. Слева всегда сам ATR (для обоих сетапов), справа — только для
 * ложного пробоя: сколько бару нужно пройти СЕГОДНЯ, чтобы дойти до уровня,
 * проколоть его и вернуться, и насколько такой день типичен. Для пробоя
 * правой половины нет: там путь до уровня уже пройден вчерашним закрытием,
 * и справа стоит именно это.
 */
function AtrPanel({
  setup,
  candles,
  liveBarAt,
}: {
  setup: LevelSetup;
  candles: Candle[] | null;
  /** Момент, на который актуален сегодняшний бар (null — данные из суточного скана). */
  liveBarAt: number | null;
}) {
  const en = useI18n().locale === "en";
  const atr = setup.atr;
  if (!(atr > 0)) return null;
  const atrPctOfPrice = (atr / setup.currentPrice) * 100;

  // Сегодняшний (незакрытый) бар — он идёт после дня, по которому считали
  // анализ. Если его ещё нет, живую часть просто не показываем.
  const analysedTo = Date.parse(setup.candlesTo);
  const liveBar = candles?.find((c) => c.t > analysedTo) ?? null;
  const progress = liveBar ? todayProgress(liveBar.h, liveBar.l, atr) : null;
  const livePrice = liveBar?.c ?? null;

  // База расчёта — цена анализа, ТА ЖЕ, что в свёрнутой шапке карточки:
  // иначе на одном экране висели бы два разных «нужен ход». Живая цена
  // показывается отдельной строкой ниже, когда успела заметно уйти.
  const returnAtr = num(setup.returnMoveAtr);
  // У 2Б цена уже ЗА уровнем: бюджет — не путь до уровня, а обратный путь.
  const budget =
    setup.bias === "false_breakout"
      ? falseBreakoutBudget(setup.currentPrice, setup.levelPrice, atr)
      : setup.bias === "false_breakout_2b" && returnAtr !== null
        ? returnMoveBudget(returnAtr, atr)
        : null;
  const is2b = setup.bias === "false_breakout_2b";
  // Пробили вверх — возврат это уход ПОД уровень, и наоборот. Считаем по
  // живой цене: сетап рассчитан по вчерашнему закрытию и за сегодня мог уже
  // отработать.
  const returned2bToday =
    is2b && livePrice !== null && (setup.direction === "short" ? livePrice < setup.levelPrice : livePrice > setup.levelPrice);
  const liveBudget =
    budget && !is2b && livePrice !== null ? falseBreakoutBudget(livePrice, setup.levelPrice, atr) : null;
  // «Заметно» — от 0.1 ATR разницы: меньше не меняет решения, а строку бы
  // добавляло каждый раз.
  const liveShifted = liveBudget !== null && Math.abs(liveBudget.totalAtr - budget!.totalAtr) >= 0.1;
  const closeDistanceAtr = num(setup.quality?.closeDistanceAtr);

  return (
    <div className="rounded-lg border border-border bg-surface-2/40 p-3">
      <div className="grid gap-3 sm:grid-cols-2 sm:divide-x sm:divide-border">
        <div className="sm:pr-3">
          <div className="text-[11px] uppercase tracking-wide text-faint">
            <Hint text={en ? "ATR measures the average daily range from low to high. One daily range is common, one and a half is less common, and two are rare. Compare distances in ATR to estimate whether the move could fit into a single day." : "ATR — средний дневной ход: на столько цена в среднем гуляет за день, от минимума до максимума. Это мерка «много или мало»: пройти один дневной ход инструменту обычно, полтора — уже нечасто, два — редко. Все расстояния в карточке заодно показаны в дневных ходах, чтобы было видно, реалистично ли это за один день."}>
              {en ? "Daily range (ATR)" : "Дневной ход (ATR)"}
            </Hint>
          </div>
          <div className="mt-0.5 flex items-baseline gap-2">
            <span className="text-lg font-semibold">{fmtAtrPrice(atr)}</span>
            <span className="text-xs text-muted">≈ {atrPctOfPrice.toFixed(1)}{en ? "% of price" : "% цены"}</span>
          </div>
          <div className="mt-1 text-xs text-muted">
            {en ? "The typical distance between the daily low and high, based on the last five ordinary days. Unusually large and small ranges are excluded." : "За обычный день цена проходит примерно столько — от минимума дня до максимума. Считаем по пяти последним обычным дням: слишком большие и слишком мелкие дни в расчёт не идут."}
          </div>
          {progress && (
            <div className="mt-2 text-xs">
              <span className="text-faint">
                {en ? "Moved today" : "Сегодня прошла"}{liveBarAt ? (en ? ` (as of ${fmtTime(liveBarAt)})` : ` (на ${fmtTime(liveBarAt)})`) : (en ? " (overnight scan)" : " (по данным ночного скана)")}:{" "}
              </span>
              <span className={progress.exhausted ? "text-warn" : "text-fg"}>
                {fmtAtrPrice(progress.movedAtr * atr)}
              </span>
              <span className="text-faint"> {en ? "or" : "— это"} {Math.round(progress.movedPct)}{en ? "% of the daily range" : "% дневного хода"}</span>
              {progress.exhausted && (
                <span className="text-warn"> {en ? "— almost all of the usual daily range has been covered" : "— дневной ход почти выбран, на импульс сегодня рассчитывать поздно"}</span>
              )}
            </div>
          )}
        </div>

        <div className="sm:pl-3">
          {budget ? (
            <>
              <div className="text-[11px] uppercase tracking-wide text-faint">
                {is2b ? (en ? "For a two-bar false breakout tomorrow" : "Чтобы ЛП2Б состоялся завтра") : (en ? "For a false breakout today" : "Чтобы ложный пробой состоялся сегодня")}
              </div>
              <div className="mt-0.5 flex items-baseline gap-2">
                {/* Сначала цена, потом «сколько это дневных ходов»: цифра
                    «1.43×ATR» сама по себе новичку ничего не говорит. */}
                <span className={clsx("text-lg font-semibold", FEASIBILITY[budget.feasibility].text)}>
                  {fmtAtrPrice(budget.totalPrice)}
                </span>
                <span className="text-xs text-muted">
                  {is2b ? (en ? "return distance" : "обратный путь") : (en ? "bar range" : "размах бара")} ≈ {atrWords(budget.totalAtr, en)}
                </span>
              </div>
              {/* У 2Б бюджет считается на ЗАВТРАШНИЙ бар, поэтому ход,
                  сделанный сегодня, на этой шкале не отмечаем — он про другой
                  день и только путал бы. */}
              <AtrRuler
                needAtr={budget.totalAtr}
                doneAtr={is2b ? undefined : progress?.movedAtr}
                tone={budget.feasibility}
              />
              <div className="mt-2 text-xs text-muted">
                {is2b ? (
                  <>
                    {en ? "Price crossed the level and closed just" : "Уровень уже пробит, и закрылись всего в"}{" "}
                    {fmtAtrPrice((budget.totalAtr - 0.08) * atr)} {en ? "beyond it. Tomorrow’s bar only needs to move back across the level." : "за ним — завтрашнему бару остаётся вернуть цену обратно под уровень. Это короткий путь: в отличие от обычного ЛП, идти до уровня уже не нужно."}
                  </>
                ) : (
                  <>
                    {en ? "In one bar, cover the distance to the level of" : "Одним баром: дойти до уровня —"} {fmtAtrPrice(budget.toLevelAtr * atr)} (
                    {atrWords(budget.toLevelAtr, en)}{en ? "), move beyond it by another" : "), проколоть его — ещё"}{" "}
                    {fmtAtrPrice(budget.pierceAtr * atr)}{en ? ", then return." : ", и вернуться обратно."}
                  </>
                )}
              </div>
              <div className="mt-1 text-xs">
                <span className={FEASIBILITY[budget.feasibility].text}>
                  {feasibilityNote(budget.feasibility, en)}
                </span>
                <span className="text-faint">
                  {" "}
                  {en ? "— moves this large occur about" : "— так широко инструмент ходит примерно"} {oddsWords(budget.oddsShare, en)}
                  {budget.feasibility !== "routine" && (en ? ", compared with 8 days out of 10 within one daily range" : ", а укладывается в один дневной ход — 8 дней из 10")}.
                </span>
              </div>
              {is2b && returned2bToday && (
                <div className="mt-1 text-xs text-profit">
                  {en ? "Price has already crossed back today (" : "Возврат уже начался: сегодня цена ушла обратно за уровень ("}{fmtAtrPrice(livePrice!)}{en ? "). The setup is playing out now and may no longer be relevant tomorrow." : "). Сетап отрабатывается прямо сейчас, заготовка на завтра может быть уже неактуальна."}
                </div>
              )}
              {liveShifted && liveBudget && (
                <div className="mt-1 text-xs text-faint">
                  {en ? "Based on the closing price for" : "Считаем от цены закрытия"} {fmtDate(setup.candlesTo)}{en ? ". The current price is" : ". Сейчас цена"} {fmtAtrPrice(livePrice!)} {en ? "and the required move is" : "— от неё нужно"}{" "}
                  <span className={FEASIBILITY[liveBudget.feasibility].text}>
                    {fmtAtrPrice(liveBudget.totalPrice)} ({atrWords(liveBudget.totalAtr, en)})
                  </span>
                  .
                </div>
              )}
            </>
          ) : (
            <>
              {(() => {
                // Пробойные сетапы гейт пропускает с закрытием до 0.5×ATR от
                // уровня (у местной опоры — LOCAL_THRESHOLDS), поэтому «путь
                // до уровня» здесь бывает и в пол-дневного хода. Раньше в
                // этом месте стояла одна фраза на все случаи — «закрылся
                // вплотную, отдельный запас хода не нужен», — и она прямо
                // противоречила числу над собой (0.44×ATR ≈ половина ATR).
                const atLevel = closeDistanceAtr === null || closeDistanceAtr <= AT_LEVEL_ATR;
                // Хватит ли остатка дневного хода на подход. Без живого бара
                // сравнивать не с чем — тогда просто не обещаем ничего.
                const enoughLeft = progress ? closeDistanceAtr! <= progress.leftAtr : null;
                const tone = atLevel || enoughLeft !== false ? "text-profit" : "text-warn";
                return (
                  <>
                    <div className="text-[11px] uppercase tracking-wide text-faint">{en ? "Distance to the level" : "Путь до уровня"}</div>
                    <div className="mt-0.5 flex items-baseline gap-2">
                      <span className={clsx("text-lg font-semibold", tone)}>
                        {closeDistanceAtr !== null ? fmtAtrPrice(closeDistanceAtr * atr) : (en ? "at the level" : "вплотную")}
                      </span>
                      {closeDistanceAtr !== null && (
                        <span className="text-xs text-muted">≈ {atrWords(closeDistanceAtr, en)}</span>
                      )}
                    </div>
                    <div className="mt-2 text-xs text-muted">
                      {atLevel ? (
                        <>
                          {en ? "The last daily candle closed right at the level. The next bar can break through without a separate approach." : "Для пробоя весь путь уже пройден: последний день закрылся вплотную к уровню, и бару остаётся только пройти сам уровень — отдельный запас хода на подход не нужен."}
                        </>
                      ) : (
                        <>
                          {en ? "The last daily candle closed short of the level by" : "Последний день закрылся не на самом уровне: до него ещё"}{" "}
                          {fmtAtrPrice(closeDistanceAtr! * atr)}{en ? ". The bar must cover this distance before a breakout." : ". Бару нужно сначала пройти это расстояние и только потом пробивать уровень."}
                        </>
                      )}
                    </div>
                    {progress && !atLevel && (
                      <div className={clsx("mt-1 text-xs", enoughLeft ? "text-faint" : "text-warn")}>
                        {enoughLeft ? (
                          <>
                            {en ? "Remaining daily range" : "Из обычного дневного хода сегодня осталось ещё"}{" "}
                            {fmtAtrPrice(progress.leftAtr * atr)} ({Math.round(progress.leftAtr * 100)}{en ? "%) — enough to reach the level." : "%) — на подход хватает."}
                          </>
                        ) : (
                          <>
                            {en ? "Remaining daily range" : "Из обычного дневного хода сегодня осталось"}{" "}
                            {fmtAtrPrice(progress.leftAtr * atr)} ({Math.round(progress.leftAtr * 100)}{en ? "%) — less than the distance to the level. A breakout today is unlikely." : "%) — меньше, чем нужно только на подход к уровню. Сегодня до пробоя, скорее всего, не дойдёт."}
                          </>
                        )}
                      </div>
                    )}
                    {progress && atLevel && !progress.exhausted && (
                      <div className="mt-1 text-xs text-faint">
                        {en ? "Remaining daily range" : "Из обычного дневного хода сегодня осталось ещё"}{" "}
                        {fmtAtrPrice(progress.leftAtr * atr)} ({Math.round(progress.leftAtr * 100)}%).
                      </div>
                    )}
                  </>
                );
              })()}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// Насколько близко к уровню закрытие считается «вплотную». Гейт пробоя
// пропускает и 0.5×ATR (см. LOCAL_THRESHOLDS в lib/recommendations/quality.ts),
// но полдневного хода до уровня — это не «вплотную», и говорить так нельзя.
const AT_LEVEL_ATR = 0.1;

function SetupCard({
  setup,
  alert,
  onAlertChange,
}: {
  setup: LevelSetup;
  /** Подписка на этот уровень, если она есть (список держит родитель). */
  alert: LevelAlert | null;
  onAlertChange: (next: LevelAlert | null) => void;
}) {
  const en = useI18n().locale === "en";
  const [open, setOpen] = useState(false);
  // Требуемый ход показываем и в свёрнутой шапке: по нему список
  // просматривают, не раскрывая каждую карточку. Считается от цены анализа —
  // живые свечи в свёрнутом виде ещё не загружены.
  const headReturnAtr = num(setup.returnMoveAtr);
  const headBudget =
    setup.bias === "false_breakout"
      ? falseBreakoutBudget(setup.currentPrice, setup.levelPrice, setup.atr)
      : setup.bias === "false_breakout_2b" && headReturnAtr !== null
        ? returnMoveBudget(headReturnAtr, setup.atr)
        : null;
  const [candles, setCandles] = useState<Candle[] | null>(null);
  const [liveBarAt, setLiveBarAt] = useState<number | null>(null);
  const [candlesFailed, setCandlesFailed] = useState(false);
  const [loadingCandles, setLoadingCandles] = useState(false);

  async function toggle() {
    const next = !open;
    setOpen(next);
    if (next && !candles && !loadingCandles) {
      setLoadingCandles(true);
      setCandlesFailed(false);
      try {
        const res = await fetch(`/api/recommendations/${setup.symbol}/candles`);
        if (res.ok) {
          const j = await res.json();
          const all: Candle[] = j.candles ?? [];
          setLiveBarAt(typeof j.liveBarAt === "number" ? j.liveBarAt : null);
          // Окно графика растягиваем так, чтобы БСУ был виден: если уровень
          // сформирован давно, без этого стрелке некуда встать.
          const bsuIdx = all.findIndex((c) => Math.abs(c.t - Date.parse(setup.bsuAt)) < DAY_MS / 2);
          const need = bsuIdx >= 0 ? all.length - bsuIdx + 5 : 0;
          setCandles(all.slice(-Math.min(Math.max(60, need), 160)));
        } else {
          setCandlesFailed(true);
        }
      } catch {
        setCandlesFailed(true);
      } finally {
        setLoadingCandles(false);
      }
    }
  }

  // Без overflow-hidden: он обрезал бы подсказки, вылезающие за карточку.
  // Скругление перенесено на саму кнопку, чтобы её фон при наведении не
  // выходил за уголки.
  return (
    // bg-surface: токена surface-1 в теме нет, и класс тут тоже ничего не
    // давал — карточка просто показывала фон страницы.
    <div className="rounded-xl border border-border bg-surface">
      <div
        className={clsx(
          "flex items-start gap-1 pr-3",
          !open && "rounded-b-xl",
        )}
      >
      <button
        onClick={toggle}
        className={clsx(
          "flex-1 min-w-0 flex items-center gap-3 p-4 text-left hover:bg-surface-2 transition rounded-t-xl",
          !open && "rounded-bl-xl",
        )}
      >
        <div className="flex-1 min-w-0">
          <div className="relative flex items-center gap-2 flex-wrap">
            <span className="font-semibold">{setup.symbol}</span>
            <BiasBadge bias={setup.bias} direction={setup.direction} />
            <Hint
              text={en ? `Level origin — ${levelTypeLabel(setup.levelType, en)}. The type identifies how the level formed, for example on a pullback, a break of structure, a role reversal or a local pivot.` : `Как построен уровень: ${levelTypeLabel(setup.levelType, en)}. Тип показывает, откуда взялась эта цена — например откат, слом структуры, зеркальный уровень или локальная опорная точка. Чем «структурнее» тип, тем чаще рынок его уважает.`}
              className="text-xs text-muted"
            >
              {levelTypeLabel(setup.levelType, en)}
            </Hint>
          </div>
          <div className="relative text-sm text-muted mt-1">
            <Hint text={en ? "The price that must be crossed for a breakout, or crossed and then reclaimed for a false breakout." : "Цена уровня — линия, от которой считается весь сетап. Именно её цена должна пробить (для пробоя) или проколоть и вернуться (для ложного пробоя)."}>
              {en ? "Level" : "Уровень"} {setup.levelPrice}
            </Hint>{" "}
            ·{" "}
            <Hint text={en ? `Closing price on the last day analyzed (${fmtDate(setup.candlesTo)}). The current day is still in progress. Expand the card to see live data.` : `Цена закрытия последнего проанализированного дня (${fmtDate(setup.candlesTo)}). Сегодняшний день ещё идёт и в расчёт сетапа не входит — раскройте карточку, чтобы увидеть текущее состояние.`}>
              {en ? "price" : "цена"} {setup.currentPrice}
            </Hint>{" "}
            ·{" "}
            <Hint
              text={
                setup.bias === "false_breakout_2b"
                  ? (en ? `Price closed on the other side of the level, ${setup.distanceAtr.toFixed(2)}×ATR beyond it. This is ${(setup.distanceAtr * 100).toFixed(0)}% of the typical daily range.` : `Насколько цена уже ушла ЗА уровень — она его пробила и закрылась с другой стороны. Мерка — дневной ход (ATR), то есть сколько инструмент обычно проходит за день: ${setup.distanceAtr.toFixed(2)}×ATR это ${(setup.distanceAtr * 100).toFixed(0)}% обычного дневного движения.`)
                  : (en ? `The remaining distance to the level is ${setup.distanceAtr.toFixed(2)}×ATR, or ${(setup.distanceAtr * 100).toFixed(0)}% of the typical daily range. Values above 1 mean it may take more than a day to reach the level.` : `Сколько цене осталось пройти до уровня. Мерка — дневной ход (ATR), то есть сколько инструмент обычно проходит за день от минимума до максимума: ${setup.distanceAtr.toFixed(2)}×ATR значит ${(setup.distanceAtr * 100).toFixed(0)}% такого дня. Чем меньше, тем ближе цена к уровню; больше 1 — за один день, скорее всего, не дойдёт.`)
              }
            >
              {setup.bias === "false_breakout_2b" ? (en ? "beyond level" : "за уровнем") : (en ? "to level" : "до уровня")}{" "}
              {setup.distanceAtr.toFixed(2)}×ATR
            </Hint>{" "}
            ·{" "}
            <Hint text={en ? `Strength counts touches, bounces and reversals at the level. This level has had ${setup.strength} reactions.` : `Сила уровня — сколько раз рынок на него отреагировал: касания, отбои, развороты. Здесь ${setup.strength}. Чем больше, тем больше участников видят эту цену и тем серьёзнее уровень.`}>
              {en ? "strength" : "сила"} {setup.strength}
            </Hint>
            {headBudget && (
              <>
                {" · "}
                <Hint
                  text={
                    setup.bias === "false_breakout_2b"
                      ? (en ? `Tomorrow’s bar needs to move ${atrWords(headBudget.totalAtr, en)} (${headBudget.totalAtr.toFixed(2)}×ATR) to cross back. The move is classed as “${feasibilityNote(headBudget.feasibility, en)}” and occurs about ${oddsWords(headBudget.oddsShare, en)}.` : `Сколько завтрашнему бару пройти, чтобы вернуть цену обратно за уровень: ${atrWords(headBudget.totalAtr, en)} (${headBudget.totalAtr.toFixed(2)}×ATR). ${FEASIBILITY[headBudget.feasibility].note[0].toUpperCase()}${FEASIBILITY[headBudget.feasibility].note.slice(1)}: такой день бывает примерно ${oddsWords(headBudget.oddsShare, en)}.`)
                      : (en ? `Today’s bar must reach the level, cross it and return. This takes ${atrWords(headBudget.totalAtr, en)} (${headBudget.totalAtr.toFixed(2)}×ATR, or ${(headBudget.totalAtr * 100).toFixed(0)}% of the typical daily range). Moves this large occur about ${oddsWords(headBudget.oddsShare, en)}.` : `Сколько сегодняшнему бару нужно пройти, чтобы сетап состоялся: дойти до уровня, проколоть его и вернуться — итого ${atrWords(headBudget.totalAtr, en)} размаха (${headBudget.totalAtr.toFixed(2)}×ATR, то есть ${(headBudget.totalAtr * 100).toFixed(0)}% обычного дневного движения). ${FEASIBILITY[headBudget.feasibility].note[0].toUpperCase()}${FEASIBILITY[headBudget.feasibility].note.slice(1)}: такой день бывает примерно ${oddsWords(headBudget.oddsShare, en)}.`)
                  }
                  className={FEASIBILITY[headBudget.feasibility].text}
                >
                  {setup.bias === "false_breakout_2b" ? (en ? "return" : "возврат") : (en ? "required move" : "нужен ход")}{" "}
                  {headBudget.totalAtr.toFixed(2)}×ATR
                </Hint>
              </>
            )}
            {setup.lastVolume != null && (
              <>
                {" · "}
                <Hint
                  text={en ? "Last day’s turnover in US dollars. Thin markets tend to have higher slippage. Red means under $10M, yellow $10M–$20M, and green over $20M." : `Оборот за последний день в долларах. Это про ликвидность: на тонком рынке цена ходит рывками, а вход и выход дороже из-за проскальзывания. Цвет: до $10 млн — тонко (красный), $10-20 млн — средне (жёлтый), больше $20 млн — комфортно (зелёный).`}
                  className={volumeClass(setup.lastVolume)}
                >
                  {en ? "volume" : "объём"} {fmtVolume(setup.lastVolume)}
                </Hint>
              </>
            )}
          </div>
        </div>
        {open ? <ChevronUp size={16} className="shrink-0" /> : <ChevronDown size={16} className="shrink-0" />}
      </button>
        <div className="pt-4">
          <LevelAlertBell
            symbol={setup.symbol}
            levelPrice={setup.levelPrice}
            direction={setup.direction}
            atr={setup.atr}
            alert={alert}
            onChange={onAlertChange}
          />
        </div>
      </div>

      {open && (
        <div className="px-4 pb-4 space-y-3">
          <div className="text-xs text-faint">
            {setup.bias === "false_breakout_2b"
              ? setup.currentPrice >= setup.levelPrice
                ? (en ? "Price broke and closed above the level" : "Уровень пробит вверх, закрылись над ним")
                : (en ? "Price broke and closed below the level" : "Уровень пробит вниз, закрылись под ним")
              : setup.levelPrice >= setup.currentPrice
                ? (en ? "Level above price" : "Уровень выше цены")
                : (en ? "Level below price" : "Уровень ниже цены")}{" "}
            · {biasLabel(setup.bias, en).toLowerCase()} {en ? "direction" : "отсюда отрабатывается в"}{" "}
            <span className={setup.direction === "long" ? "text-profit" : "text-loss"}>
              {directionLabel(setup.direction, en)}
            </span>
          </div>
          <AtrPanel setup={setup} candles={candles} liveBarAt={liveBarAt} />

          <QualityChips q={setup.quality} atr={setup.atr} bias={setup.bias} />

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            <span className="text-accent">{en ? "Origin bar —" : "БСУ —"} {fmtDate(setup.bsuAt)}</span>
            <span className="text-faint">
              {en ? "based on the close of" : "анализ по закрытию"} {fmtDate(setup.candlesTo)}{en ? ". Today’s unfinished bar is dimmed" : "; сегодняшний бар ещё формируется и показан приглушённым"}
            </span>
          </div>

          {loadingCandles && <div className="text-sm text-muted">{en ? "Loading…" : "Загрузка…"}</div>}
          {candlesFailed && (
            <div role="alert" className="text-sm text-loss">
              {en ? "Could not load the chart. Reopen this card to retry." : "Не удалось загрузить график. Откройте карточку ещё раз."}
            </div>
          )}
          {candles && candles.length === 0 && (
            <div className="text-sm text-muted">{en ? "No candles available." : "Свечей пока нет."}</div>
          )}
          {candles && candles.length > 0 && (
            <LevelSnapshot
              candles={candles}
              levelPrice={setup.levelPrice}
              bsuAt={Date.parse(setup.bsuAt)}
              analysedTo={Date.parse(setup.candlesTo)}
              levelAbovePrice={setup.levelPrice >= setup.currentPrice}
            />
          )}

          <div className="grid sm:grid-cols-2 gap-3 text-sm">
            <div>
              <div className="font-medium text-profit mb-1">{en ? "Breakout factors" : "За пробой"}</div>
              {setup.signals.for.length === 0 ? (
                <div className="text-faint">—</div>
              ) : (
                <ul className="space-y-0.5">
                  {setup.signals.for.map((s) => (
                    <li key={s} className="text-muted">
                      + {signalLabel(s, en)}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <div className="font-medium text-loss mb-1">{en ? "False breakout factors" : "За ложный пробой"}</div>
              {setup.signals.against.length === 0 ? (
                <div className="text-faint">—</div>
              ) : (
                <ul className="space-y-0.5">
                  {setup.signals.against.map((s) => (
                    <li key={s} className="text-muted">
                      − {signalLabel(s, en)}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function RecommendationsView({ downloads = [] }: { downloads?: PerimetrPlatform[] }) {
  const en = useI18n().locale === "en";
  const [feature, setFeature] = useState<FeatureValue | null>(null);
  const [setups, setSetups] = useState<LevelSetup[]>([]);
  // Подписки на уровни — одним запросом на всю страницу, а не по одному из
  // каждой карточки: их десяток, и десяток одинаковых запросов на загрузке
  // списка не нужен никому.
  const [alerts, setAlerts] = useState<LevelAlert[]>([]);
  const [filter, setFilter] = useState<Bias | "all">("all");
  const [directionFilter, setDirectionFilter] = useState<Direction | "all">("all");
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    async function load() {
      const [featureRes, setupsRes] = await Promise.all([
        fetch("/api/features?key=tradeRecommendations"),
        fetch("/api/recommendations"),
      ]);
      if (featureRes.ok) setFeature((await featureRes.json()).value);
      if (setupsRes.ok) setSetups((await setupsRes.json()).setups ?? []);
      else setFailed(true);
      // Отдельно и без ожидания: список уровней важнее, а колокольчики
      // дорисуются, когда приедут. Ошибку глотаем — уведомления это
      // дополнение к странице, а не условие её работы.
      fetch("/api/recommendations/alerts")
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => j && setAlerts(j.alerts ?? []))
        .catch(() => {});
    }
    void load().catch(() => setFailed(true)).finally(() => setLoading(false));
  }, []);

  if (!loading && feature && !feature.enabled) {
    return <div className="p-6 text-muted">{en ? "Recommendations are disabled." : "Функция «Рекомендации» отключена."}</div>;
  }

  const filtered = setups.filter(
    (s) => (filter === "all" || s.bias === filter) && (directionFilter === "all" || s.direction === directionFilter),
  );

  // Счётчик на кнопке — сколько карточек останется, если её нажать СЕЙЧАС,
  // то есть с учётом фильтра другой строки. Иначе «Шорт 40» рядом с
  // «ЛП2Б», где шортов всего три, обещал бы не то, что покажет клик.
  const countBias = (key: Bias | "all") =>
    setups.filter(
      (s) => (key === "all" || s.bias === key) && (directionFilter === "all" || s.direction === directionFilter),
    ).length;
  const countDirection = (key: Direction | "all") =>
    setups.filter((s) => (filter === "all" || s.bias === filter) && (key === "all" || s.direction === key)).length;
  const biasCounts = Object.fromEntries(BIAS_FILTERS.map((f) => [f.key, countBias(f.key)])) as Record<
    Bias | "all",
    number
  >;
  const directionCounts = Object.fromEntries(DIRECTION_FILTERS.map((f) => [f.key, countDirection(f.key)])) as Record<
    Direction | "all",
    number
  >;

  return (
    <div className="p-4 md:p-6 space-y-4 max-w-4xl mx-auto">
      <div>
        <h1 className="text-xl font-semibold">{en ? "Recommendations" : "Рекомендации"}</h1>
        <p className="text-sm text-muted mt-1">
          {en ? "Daily watchlist of Binance USDT perpetuals with at least $1M in daily turnover. We show one setup per instrument near a recent level, formed in the last six months. Use these levels to prepare for the trading day." : <>
          Инструменты, готовые к торговле сегодня: из всех бессрочных USDT-контрактов Binance — крипта плюс
          золото, серебро и акции — остаются только те, где
          вчерашний день закрылся вплотную к уровню, слева нет распила и глубоких ложных пробоев, а за
          уровнем пусто. Уровни берём только свежие — образованные за последние полгода. Инструменты с
          дневным оборотом меньше $1 млн не показываем совсем: на таком стакане исполнение съедает сетап. На инструмент — один, самый сильный сетап. Не сигнал «покупай/продавай» — только
          подготовка к торговому дню, решение за вами.</>}
        </p>
      </div>

      {/* Ссылки ведут на редирект nginx (/api/perimetr/download/…, он считает скачивание), а не на файл
          напрямую: имя установщика меняется с каждым релизом «Периметра», а
          сам редирект на хосте всегда указывает на актуальную версию (см.
          deploy/nginx/nginx.conf). */}
      <div className="rounded-xl border border-border bg-surface p-4 flex flex-wrap items-center gap-3">
        <div className="flex-1 min-w-[200px]">
          <div className="font-medium">{en ? "PERIMETR" : "ПЕРИМЕТР"}</div>
          <div className="text-sm text-muted mt-0.5">{en ? "Chart pattern scanner" : "Сканер торговых формаций"}</div>
        </div>
        <div className="flex gap-2 flex-wrap">
          {downloads.length === 0 && (
            <span className="text-sm text-muted">{en ? "Downloads are currently unavailable." : "Установщики временно недоступны."}</span>
          )}
          {downloads.map(platform => (
            <a key={platform}
              href={`/api/perimetr/download/${platform}`}
              className="inline-flex items-center gap-1.5 rounded-lg bg-accent/15 text-accent px-3 py-1.5 text-sm font-medium hover:bg-accent/25 transition"
            >
              {platform === "windows" ? <><Download size={14} /> Windows</>
                : platform === "mac" ? <><AppleLogo size={14} /> macOS</>
                : <><Smartphone size={14} /> Android</>}
            </a>
          ))}
        </div>
      </div>

      <div className="flex gap-2 flex-wrap">
        {BIAS_FILTERS.map((f) => (
          <button
            key={f.key}
            onClick={() => setFilter(f.key)}
            className={clsx(
              "px-3 py-1.5 rounded-lg text-sm transition",
              filter === f.key ? "bg-accent/15 text-accent" : "text-muted hover:bg-surface-2",
              biasCounts[f.key] === 0 && filter !== f.key && "opacity-50",
            )}
          >
            {en ? f.en : f.label} <FilterCount value={biasCounts[f.key]} active={filter === f.key} />
          </button>
        ))}
      </div>

      <div className="flex gap-2 flex-wrap">
        {DIRECTION_FILTERS.map((f) => (
          <button
            key={f.key}
            onClick={() => setDirectionFilter(f.key)}
            className={clsx(
              "px-3 py-1.5 rounded-lg text-sm transition",
              directionFilter === f.key ? "bg-accent/15 text-accent" : "text-muted hover:bg-surface-2",
              directionCounts[f.key] === 0 && directionFilter !== f.key && "opacity-50",
            )}
          >
            {en ? f.en : f.label} <FilterCount value={directionCounts[f.key]} active={directionFilter === f.key} />
          </button>
        ))}
      </div>

      {loading ? (
        <div className="text-muted text-sm">{en ? "Loading…" : "Загрузка…"}</div>
      ) : failed ? (
        <div role="alert" className="text-sm text-loss">
          {en ? "Could not load recommendations. Refresh the page to retry." : "Не удалось загрузить рекомендации. Обновите страницу."}
        </div>
      ) : filtered.length === 0 && setups.length > 0 ? (
        <div className="text-muted text-sm">{en ? "No setups match these filters." : "Под эти фильтры сетапов нет."}</div>
      ) : filtered.length === 0 ? (
        <div className="text-muted text-sm">{en ? "No levels near the current price. Data updates daily." : "Пока нет уровней рядом с ценой — данные обновляются раз в сутки."}</div>
      ) : (
        <div className="space-y-3">
          {filtered.map((s) => (
            <SetupCard
              key={s.id}
              setup={s}
              alert={
                alerts.find((a) => a.symbol === s.symbol && a.levelPrice === s.levelPrice) ?? null
              }
              onAlertChange={(next) =>
                setAlerts((prev) => {
                  const rest = prev.filter(
                    (a) => !(a.symbol === s.symbol && a.levelPrice === s.levelPrice),
                  );
                  return next ? [...rest, next] : rest;
                })
              }
            />
          ))}
        </div>
      )}
    </div>
  );
}
