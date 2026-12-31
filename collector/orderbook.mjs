// Поддержание локального стакана Binance по diff-depth стриму — для USDⓈ-M
// Futures (market="futures") и Spot (market="spot"). Корректная синхронизация
// по правилам Binance (snapshot + sequence + ресинк). Без внешних зависимостей.
//
// Различия рынков:
//   futures: WS fstream …@depth@500ms, REST /fapi/v1/depth (limit 1000),
//            непрерывность по pu (pu == u предыдущего).
//   spot:    WS stream …@depth@100ms,  REST /api/v3/depth (limit 5000),
//            непрерывность по U (U == u предыдущего + 1), поля pu нет.

import { deflateSync, inflateSync } from "node:zlib";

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

  let generation = 0;
  let candidate = null, resumeTimer;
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
  // Spot snapshots contain 5x as many levels. A quiet book never polls REST.
  const cooldown = isSpot ? 300_000 : 60_000;
  let nextRefresh = 0;
  let failures = 0;
  let refresh = null;
  let lowTrigger, highTrigger;

  function applySide(map, levels) {
    for (const [p, q] of levels) {
      const qty = Number(q);
      if (qty === 0) map.delete(p);
      else map.set(p, qty);
    }
  }

  function snapshotEdge(rows, bid) {
    let prev = bid ? Infinity : 0;
    if (!Array.isArray(rows) || !rows.length) throw new Error("Empty depth snapshot");
    for (const [price, size] of rows) {
      const p = Number(price), q = Number(size);
      if (!(Number.isFinite(p) && p > 0 && Number.isFinite(q) && q > 0 && (bid ? p < prev : p > prev))) {
        throw new Error("Invalid depth level");
      }
      prev = p;
    }
    return prev;
  }

  function snapshotBounds(snap) {
    const floor = snapshotEdge(snap.bids, true);
    const ceiling = snapshotEdge(snap.asks, false);
    const bid = Number(snap.bids[0][0]);
    const ask = Number(snap.asks[0][0]);
    if (!Number.isSafeInteger(snap.lastUpdateId) || bid >= ask) throw new Error("Invalid depth snapshot");
    return { floor, ceiling, mid: (bid + ask) / 2 };
  }

  function setBounds({ floor, ceiling, mid }, extend) {
    // While sequence continuity holds, earlier snapshots still cover the far
    // side. Never infer coverage from the outermost sparse WebSocket change.
    bidFloor = extend ? Math.min(bidFloor, floor) : floor;
    askCeiling = extend ? Math.max(askCeiling, ceiling) : ceiling;
    // Measure the safety margin from a single snapshot, not the combined
    // range. Returning through known prices must not trigger another fetch.
    const reserve = width => Math.min(width * 0.8, Math.max(mid * 0.0012, width * 0.6));
    lowTrigger = bidFloor + reserve(mid - floor);
    highTrigger = askCeiling - reserve(ceiling - mid);
  }

  function cancelRefresh() {
    if (!refresh) return;
    clearTimeout(refresh.timer);
    refresh.controller.abort();
    refresh = null;
  }

  function failRefresh(error, retryAfter = 0) {
    cancelRefresh();
    failures = Math.min(failures + 1, 5);
    const backoff = Math.min(900_000, cooldown * 2 ** (failures - 1));
    nextRefresh = Date.now() + Math.max(backoff, retryAfter);
    onError?.(error);
  }

  function commitRefresh() {
    const { snap, events, bounds } = refresh;
    // REST can lead the socket. Wait for the same continuous stream to reach
    // the snapshot, keeping the previous book available in the meantime.
    if (!snap || lastU < snap.lastUpdateId) return;
    for (const p of bids.keys()) if (Number(p) >= bounds.floor) bids.delete(p);
    for (const p of asks.keys()) if (Number(p) <= bounds.ceiling) asks.delete(p);
    applySide(bids, snap.bids);
    applySide(asks, snap.asks);
    // Quantities are absolute. Replay only the changes newer than REST.
    // No awaits in this section and no new epoch on an uninterrupted stream.
    for (const ev of events) {
      if (ev.u <= snap.lastUpdateId) continue;
      applySide(bids, ev.b ?? []);
      applySide(asks, ev.a ?? []);
    }
    setBounds(bounds, true);
    clearTimeout(refresh.timer);
    refresh = null;
    failures = 0;
  }

  async function fetchRefresh(job) {
    try {
      const res = await fetch(REST_URL, {
        headers: { accept: "application/json" },
        signal: job.controller.signal,
      });
      if (job !== refresh) return;
      if (!res.ok) {
        const retry = res.headers?.get("retry-after");
        const wait = Number(retry) * 1000 || Date.parse(retry) - Date.now() || 0;
        return failRefresh(new Error(`Depth refresh HTTP ${res.status}`), wait);
      }
      const snap = await res.json();
      if (job !== refresh) return;
      const bounds = snapshotBounds(snap);
      if (snap.lastUpdateId < job.since) throw new Error("Stale depth snapshot");
      job.bounds = bounds;
      job.snap = snap;
      commitRefresh();
    } catch (error) {
      if (job === refresh) failRefresh(error);
    }
  }

  // Called at the existing sampling cadence only for markets collecting Z-score.
  function maintainDepth(mid) {
    if (!synced || !firstApplied || closed || refresh || (mid > lowTrigger && mid < highTrigger)) return;
    const now = Date.now();
    if (now < nextRefresh) return;
    nextRefresh = now + cooldown;
    refresh = {
      since: lastU,
      controller: new AbortController(),
      events: [],
      timer: setTimeout(() => failRefresh(new Error("Depth refresh timeout")), 10_000),
    };
    void fetchRefresh(refresh);
  }

  function applyEvent(ev) {
    applySide(bids, ev.b ?? []);
    applySide(asks, ev.a ?? []);
    lastU = ev.u;
    appliedCount++;
    updatedAt = Date.now();
    if (refresh) {
      if (refresh.events.length >= 128) return failRefresh(new Error("Depth refresh buffer full"));
      refresh.events.push(ev);
      commitRefresh();
    }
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
    const id = ++generation;
    clearTimeout(resumeTimer);
    candidate = null;
    cancelRefresh();
    resyncing = true;
    synced = false;
    firstApplied = false;
    resyncCount++;
    try {
      const res = await fetch(REST_URL, { headers: { accept: "application/json" } });
      if (!res.ok) throw new Error(`REST HTTP ${res.status}`);
      const snap = await res.json();
      if (id !== generation || closed) return;
      setBounds(snapshotBounds(snap), false);
      nextRefresh = Math.max(nextRefresh, Date.now() + cooldown);
      snapLastUpdateId = snap.lastUpdateId;
      updatedAt = 0;
      epoch = Math.floor(Date.now() / 1000);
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
      if (id !== generation || closed) return;
      resyncing = false;
      onError?.(err);
      setTimeout(() => { if (id === generation) void snapshotAndSync(); }, 1000);
    }
  }

  // A checkpoint is a candidate only. No level is published until the new
  // socket proves continuity. Never merge a stale far side into a fresh book.
  function checkpoint() {
    if (!synced || !firstApplied || Date.now()-updatedAt>10000) return;
    return deflateSync(JSON.stringify({
      v:1, sym, market, updatedAt, lastU, epoch, bidFloor, askCeiling, lowTrigger, highTrigger,
      bids:[...bids], asks:[...asks],
    }), {level:1});
  }

  function restore(data) {
    if (!data) return;
    try {
      const c = JSON.parse(inflateSync(data, {maxOutputLength: 16*1024*1024}).toString());
      if (c.v !== 1 || c.sym !== sym || c.market !== market ||
          !Number.isSafeInteger(c.lastU) || !Number.isSafeInteger(c.epoch) ||
          !Number.isFinite(c.updatedAt) || Date.now()-c.updatedAt>30000 || Date.now()<c.updatedAt ||
          ![c.bidFloor,c.askCeiling,c.lowTrigger,c.highTrigger].every(Number.isFinite) ||
          !(c.bidFloor>0 && c.bidFloor<c.askCeiling)) return;
      for (const levels of [c.bids,c.asks]) {
        if (!Array.isArray(levels) || !levels.length ||
            !levels.every(([p,q])=>Number.isFinite(+p) && +p>0 && Number.isFinite(q) && q>0)) return;
      }
      return c;
    } catch { return; }
  }

  function onMessage(raw) {
    let ev;
    try {
      ev = JSON.parse(raw);
    } catch {
      return;
    }
    if (ev.e !== "depthUpdate") return;
    if (candidate) {
      const c = candidate;
      if (ev.u <= c.lastU) return;
      candidate = null;
      clearTimeout(resumeTimer);
      const contiguous = isSpot ? ev.U <= c.lastU+1 && ev.u >= c.lastU+1 : ev.pu === c.lastU;
      if (!contiguous || !Number.isSafeInteger(ev.u) || Date.now()-c.updatedAt>30000) {
        buffer.push(ev);
        void snapshotAndSync();
        return;
      }
      bids.clear();
      asks.clear();
      applySide(bids,c.bids);
      applySide(asks,c.asks);
      ({bidFloor,askCeiling,epoch,lowTrigger,highTrigger}=c);
      applyEvent(ev);
      firstApplied = synced = true;
      return;
    }
    if (!synced) {
      buffer.push(ev);
      return;
    }
    if (!handleEvent(ev)) {
      onResync?.("stream");
      if (!resyncing) snapshotAndSync();
    }
  }

  function connect(data) {
    if (closed) return;
    ws = new WebSocket(WS_URL);
    ws.addEventListener("open", () => {
      buffer = [];
      synced = false;
      candidate = restore(data);
      data = null;
      if (candidate) resumeTimer = setTimeout(snapshotAndSync, 3000);
      else void snapshotAndSync();
    });
    ws.addEventListener("message", (e) => onMessage(e.data));
    ws.addEventListener("close", () => {
      ++generation;
      clearTimeout(resumeTimer);
      candidate = null;
      cancelRefresh();
      const saved = closed ? undefined : checkpoint();
      synced = false;
      if (!closed) setTimeout(() => connect(saved), 1000);
    });
    ws.addEventListener("error", (e) => {
      onError?.(e?.message ? new Error(e.message) : new Error("ws error"));
      try { ws.close(); } catch {}
    });
  }

  function close() {
    closed = true;
    clearTimeout(resumeTimer);
    cancelRefresh();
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
    checkpoint,
    close,
    bestBid,
    bestAsk,
    maintainDepth,
    get synced() { return synced; },
    get updatedAt() { return updatedAt; },
    get epoch() { return epoch; },
    get bidFloor() { return bidFloor; },
    get askCeiling() { return askCeiling; },
    get stats() { return { resyncCount, appliedCount, bidLevels: bids.size, askLevels: asks.size }; },
    get url() { return WS_URL; },
  };
}
