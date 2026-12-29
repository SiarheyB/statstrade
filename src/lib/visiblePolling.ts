// Для фонового обновления интерфейса. Напоминания и синхронизация данных
// живут отдельно и не зависят от того, видна ли сейчас вкладка.
export function startVisiblePolling(
  poll: () => Promise<void>,
  intervalMs: number,
  immediate = true,
): () => void {
  let busy = false;
  let timer: ReturnType<typeof setInterval> | undefined;

  async function tick() {
    if (busy || document.hidden) return;
    busy = true;
    try {
      await poll();
    } catch {
      // При временном сбое сохраняем последние данные до следующего опроса.
    } finally {
      busy = false;
    }
  }

  function schedule(refresh: boolean) {
    clearInterval(timer);
    if (document.hidden) return;
    timer = setInterval(tick, intervalMs);
    if (refresh) void tick();
  }

  const onVisibility = () => schedule(true);
  document.addEventListener("visibilitychange", onVisibility);
  schedule(immediate);
  return () => {
    document.removeEventListener("visibilitychange", onVisibility);
    clearInterval(timer);
  };
}
