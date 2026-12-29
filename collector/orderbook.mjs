// Поддержание локального стакана Binance по diff-depth стриму — для USDⓈ-M
// Futures (market="futures") и Spot (market="spot"). Корректная синхронизация
// по правилам Binance (snapshot + sequence + ресинк). Без внешних зависимостей.
//
// Различия рынков:
//   futures: WS fstream …@depth@500ms, REST /fapi/v1/depth (limit 1000),
//            непрерывность по pu (pu == u предыдущего).
//   spot:    WS stream …@depth@100ms,  REST /api/v3/depth (limit 5000),
//            непрерывность по U (U == u предыдущего + 1), поля pu нет.

export function createOrderBook({ symbol, market = "futures", onResync, onError } = {}) {
  const sym = symbol.toLowerCase();
  const isSpot = market === "spot";
  const WS_URL = isSpot
    ? `wss://stream.binance.com:9443/ws/${sym}@depth@100ms`
    : `wss://fstream.binance.com/ws/${sym}@depth@500ms`;
  const REST_URL = isSpot
    ? `https://api.binance.com/api/v3/depth?symbol=${sym.toUpperCase()}&limit=5000`
    : `https://fapi.binance.com/fapi/v1/depth?symbol=${sym.toUpperCase()}&limit=1000`;

  const bids = new Map();
  const asks = new Map();

  let ws = null;
  let buffer = [];
  let synced = false;
  let lastU = null;
  let snapLastUpdateId = null;
  let firstApplied = false;
  let resyncing = false;
  let closed = false;
  let resyncCount = 0;
  let appliedCount = 0;
  let updatedAt = 0;
  let bidFloor, askCeiling, epoch;

  function applySide(map, levels) {
    for (const [p, q] of levels) {
      const qty = Number(q);
      if (qty === 0) map.delete(p);
      else map.set(p, qty);
    }
  }

  function applyEvent(ev) {
    applySide(bids, ev.b ?? []);
    applySide(asks, ev.a ?? []);
    lastU = ev.u;
    appliedCount++;
    updatedAt = Date.now();
  }

  // Применить событие к синхронизированному стакану. false → нужен ресинк.
  function handleEvent(ev) {
    if (!firstApplied) {
      if (ev.u < snapLastUpdateId || (isSpot && ev.u === snapLastUpdateId)) return true;
      if (isSpot) {
        // Spot: первое событие должно охватывать snapLastUpdateId+1.
        if (ev.U <= snapLastUpdateId + 1 && ev.u >= snapLastUpdateId + 1) {
          applyEvent(ev);
          firstApplied = true;
          return true;
        }
        return ev.U > snapLastUpdateId + 1 ? false : true; // пропуск → ресинк
      }
      // Futures: первое событие охватывает snapLastUpdateId.
      if (ev.U <= snapLastUpdateId || ev.pu === snapLastUpdateId) {
        applyEvent(ev);
        firstApplied = true;
        return true;
      }
      return false;
    }
    // Непрерывность потока.
    if (isSpot) {
      if (ev.U !== lastU + 1) return false;
    } else if (ev.pu !== lastU) {
      return false;
    }
    applyEvent(ev);
    return true;
  }

  async function snapshotAndSync() {
    if (closed) return;
    resyncing = true;
    synced = false;
    firstApplied = false;
    resyncCount++;
    try {
      const res = await fetch(REST_URL, { headers: { accept: "application/json" } });
      if (!res.ok) throw new Error(`REST HTTP ${res.status}`);
      const snap = await res.json();
      snapLastUpdateId = snap.lastUpdateId;
      updatedAt = 0;
      epoch = Math.floor(Date.now() / 1000);
      bidFloor = Number(snap.bids.at(-1)?.[0]);
      askCeiling = Number(snap.asks.at(-1)?.[0]);
      bids.clear();
      asks.clear();
      applySide(bids, snap.bids);
      applySide(asks, snap.asks);
      lastU = snapLastUpdateId;

      const pending = buffer;
      buffer = [];
      synced = true;
      resyncing = false;
      for (const ev of pending) {
        if (!handleEvent(ev)) {
          onResync?.("buffer");
          return snapshotAndSync();
        }
      }
    } catch (err) {
      resyncing = false;
      onError?.(err);
      setTimeout(snapshotAndSync, 1000);
    }
  }

  function onMessage(raw) {
    let ev;
    try {
      ev = JSON.parse(raw);
    } catch {
      return;
    }
    if (ev.e !== "depthUpdate") return;
    if (!synced) {
      buffer.push(ev);
      return;
    }
    if (!handleEvent(ev)) {
      onResync?.("stream");
      if (!resyncing) snapshotAndSync();
    }
  }

  function connect() {
    if (closed) return;
    ws = new WebSocket(WS_URL);
    ws.addEventListener("open", () => {
      buffer = [];
      synced = false;
      snapshotAndSync();
    });
    ws.addEventListener("message", (e) => onMessage(e.data));
    ws.addEventListener("close", () => {
      synced = false;
      if (!closed) setTimeout(connect, 1000);
    });
    ws.addEventListener("error", (e) => {
      onError?.(e?.message ? new Error(e.message) : new Error("ws error"));
      try { ws.close(); } catch {}
    });
  }

  function close() {
    closed = true;
    try { ws?.close(); } catch {}
  }

  function bestBid() {
    let best = null;
    for (const [p, q] of bids) {
      const price = Number(p);
      if (best === null || price > best.price) best = { price, qty: q };
    }
    return best;
  }
  function bestAsk() {
    let best = null;
    for (const [p, q] of asks) {
      const price = Number(p);
      if (best === null || price < best.price) best = { price, qty: q };
    }
    return best;
  }

  return {
    bids,
    asks,
    connect,
    close,
    bestBid,
    bestAsk,
    get synced() { return synced; },
    get updatedAt() { return updatedAt; },
    get epoch() { return epoch; },
    get bidFloor() { return bidFloor; },
    get askCeiling() { return askCeiling; },
    get stats() { return { resyncCount, appliedCount, bidLevels: bids.size, askLevels: asks.size }; },
    get url() { return WS_URL; },
  };
}
