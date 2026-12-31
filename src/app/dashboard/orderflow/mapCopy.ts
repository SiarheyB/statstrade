import { BANDS, HISTORY } from "@/lib/depth";
import type { Locale } from "@/lib/i18n/core";
import { copy } from "./depth/copy";
import type { MapZone } from "./mapModel";

export const mapCopy = {
  ru: {
    ...copy.ru,
    missingBar: "Недостаточно данных за последнюю закрытую свечу",
    shallow: "Недостаточная глубина для Z-score",
    observed: "Частичные данные",
    observedHint: "Штриховка показывает отклонение объёма только видимых заявок. Сравнение идёт с такими же неполными данными после последней синхронизации стакана. Изменение охвата может повлиять на результат.",
    observedShort: "Только видимые заявки",
    stable: "Объём в истории не менялся",
    buyOrders: "Заявки на покупку",
    sellOrders: "Заявки на продажу",
    buySide: "На покупку",
    sellSide: "На продажу",
    zone: "Зона Z-score",
    deviation: (value: string, above: boolean) =>
      `На ${value}σ ${above ? "выше" : "ниже"} среднего за ${HISTORY} свечей`,
    filters: "Параметры",
    colorsLabel: "Диапазоны и цвета",
    opacityHint: "Непрозрачность цветных зон Z-score. При 0% зоны скрыты.",
    imbalance: "Дисбаланс",
    periods: "Для Z-score и глубины стакана выберите интервал от 1m до 1w.",
    unsupported: "Зоны Z-score и глубина стакана доступны для BTCUSDT и ETHUSDT на Binance.",
    left: "Профиль дельты слева",
    candle: "Изменение с открытия текущей свечи",
    limits: "Лимитные заявки от",
    reset: "Сбросить Z-score",
    walls:
      "Цвет лимиток определяется положением относительно средней цены между лучшим бидом и аском за интервал.",
    noTradeDelta: "Нет данных о направлении сделок",
  },
  en: {
    ...copy.en,
    missingBar: "Not enough data for the last closed candle",
    shallow: "Insufficient depth for Z-score",
    observed: "Partial data",
    observedHint: "Hatching shows changes in visible volume only, compared with other partial observations since the last book sync. Changes in coverage can affect the result.",
    observedShort: "Visible orders only",
    stable: "No volume variation in history",
    buyOrders: "Buy orders",
    sellOrders: "Sell orders",
    buySide: "Buy",
    sellSide: "Sell",
    zone: "Z-score zone",
    deviation: (value: string, above: boolean) =>
      `${value}σ ${above ? "above" : "below"} the ${HISTORY}-bar average`,
    filters: "Parameters",
    colorsLabel: "Bands and colors",
    opacityHint: "Opacity of the colored Z-score zones. At 0% the zones are hidden.",
    imbalance: "Imbalance",
    periods: "Choose an interval from 1m to 1w to see Z-score and order book depth.",
    unsupported: "Z-score zones and depth are available for BTCUSDT and ETHUSDT on Binance.",
    left: "Delta profile on the left",
    candle: "Change from the open of the current candle",
    limits: "Limit orders from",
    reset: "Reset Z-score",
    walls:
      "Limit orders are colored by their position relative to the average midpoint of the best bid and ask in each interval.",
    noTradeDelta: "No trade direction data",
  },
};

function zoneNumbers(locale: Locale) {
  return {
    price: new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    volume: new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }),
    compact: new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 }),
  };
}
const numbers = { ru: zoneNumbers("ru"), en: zoneNumbers("en") };

// Keep the decimal places stable between quarter steps in both the slider and the legend.
export function formatThreshold(value: number, locale: Locale) {
  return value.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function zoneSummary(zone: MapZone, locale: Locale) {
  const l = mapCopy[locale];
  const fmt = numbers[locale];
  const low = Math.min(zone.inner, zone.outer);
  const high = Math.max(zone.inner, zone.outer);
  const buy = zone.band < BANDS.length;
  const magnitude = fmt.price.format(Math.abs(zone.z));
  const prefix = zone.observed ? "≈" : "";
  const exact = zone.volume == null ? null : prefix + fmt.volume.format(zone.volume);
  return {
    side: buy ? l.buySide : l.sellSide,
    orders: buy ? l.buyOrders : l.sellOrders,
    range: `${fmt.price.format(low)} – ${fmt.price.format(high)}`,
    compact: zone.volume != null && zone.volume >= 1000 ? prefix + fmt.compact.format(zone.volume) : exact,
    exact,
    score: `${zone.z < 0 ? "−" : "+"}${magnitude}σ`,
    explanation: l.deviation(magnitude, zone.z > 0),
  };
}
