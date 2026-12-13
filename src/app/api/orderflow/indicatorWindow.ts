// Последние полностью закрытые свечи. В Binance начало недельной
// свечи приходится на понедельник, а Unix-эпоха начинается в четверг.
export function closedWindow(
  interval: string,
  step: number,
  duration: number,
  now = Date.now(),
) {
  const offset = interval === "1w" ? 4 * 86_400_000 : 0;
  const boundary = Math.floor((now - offset) / step) * step + offset;
  return { fromMs: boundary - duration, toMs: boundary - 1 };
}
