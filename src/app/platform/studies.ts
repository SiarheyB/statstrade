import type { Bar, Study } from "./market";

function ema(values: number[], n: number) {
  let current = values[0];
  return values.map((x) => (current += ((x - current) * 2) / (n + 1)));
}
function wilder(values: number[], n: number) {
  let current = 0;
  return values.map(
    (v, i) => (current = i < n ? current + v / n : (current * (n - 1) + v) / n),
  );
}
export function calculate(study: Study, bars: Bar[]): number[][] {
  const prices = bars.map((b) => b.close);
  const windowAt = (i: number, n: number) => prices.slice(i + 1 - n, i + 1);
  const avg = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
  switch (study) {
    case "Объём":
      return [bars.map((b) => b.volume)];
    case "EMA 20":
      return [ema(prices, 20)];
    case "SMA 50":
      return [prices.map((_, i) => (i < 49 ? NaN : avg(windowAt(i, 50))))];
    case "WMA 20":
      return [
        prices.map((_, i) =>
          i < 19
            ? NaN
            : windowAt(i, 20).reduce((sum, p, j) => sum + p * (j + 1), 0) / 210,
        ),
      ];
    case "Bollinger": {
      const mid = prices.map((_, i) => (i < 19 ? NaN : avg(windowAt(i, 20))));
      const span = mid.map(
        (m, i) => 2 * Math.sqrt(avg(windowAt(i, 20).map((p) => (p - m) ** 2))),
      );
      return [
        mid,
        mid.map((m, i) => m + span[i]),
        mid.map((m, i) => m - span[i]),
      ];
    }
    case "VWAP": {
      let day = -1,
        total = 0,
        vol = 0;
      return [
        bars.map((b) => {
          const d = Math.floor(b.time / 86400);
          if (day !== d) {
            day = d;
            vol = total = 0;
          }
          total += ((b.high + b.low + b.close) / 3) * b.volume;
          vol += b.volume;
          return vol ? total / vol : NaN;
        }),
      ];
    }
    case "MACD": {
      const slow = ema(prices, 26),
        line = ema(prices, 12).map((v, i) => v - slow[i]);
      return [line, ema(line, 9)];
    }
    case "ATR 14": {
      const tr = bars.map(
        (b, i) =>
          Math.max(b.high, prices[i - 1] ?? b.high) -
          Math.min(b.low, prices[i - 1] ?? b.low),
      );
      return [wilder(tr, 14).map((v, i) => (i < 13 ? NaN : v))];
    }
    case "RSI 14": {
      const changes = prices.slice(1).map((v, i) => v - prices[i]);
      const up = wilder(
          changes.map((v) => Math.max(0, v)),
          14,
        ),
        down = wilder(
          changes.map((v) => Math.max(0, -v)),
          14,
        );
      return [
        [
          NaN,
          ...up.map((v, i) =>
            i < 13 ? NaN : v + down[i] === 0 ? 50 : (100 * v) / (v + down[i]),
          ),
        ],
      ];
    }
    case "Stoch":
      return [
        bars.map((b, i) => {
          if (i < 13) return NaN;
          const w = bars.slice(i - 13, i + 1),
            lo = Math.min(...w.map((x) => x.low)),
            hi = Math.max(...w.map((x) => x.high));
          return hi === lo ? 50 : (100 * (b.close - lo)) / (hi - lo);
        }),
      ];
  }
}
