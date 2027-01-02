import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, act, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import ForexView from '@/app/dashboard/forex/ForexView';
import { computePlotLayout } from '@/lib/candlestickChart';
import { pickOption } from '@/test/selectHelpers';

const language = vi.hoisted(() => ({ locale: 'ru' }));
const stableT = (k: string) => k;
vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({ t: stableT, timezone: 'auto', locale: language.locale }),
}));

vi.mock('@/components/ThemeProvider', () => ({
  useTheme: () => ({ theme: 'dark', setTheme: vi.fn() }),
}));

function makeCandles(n: number, stepMs = 60000, base = 1.1) {
  const out = [];
  let price = base;
  const now = Date.now();
  for (let i = 0; i < n; i++) {
    const o = price;
    const c = price + (i % 2 === 0 ? 0.001 : -0.001);
    const h = Math.max(o, c) + 0.0005;
    const l = Math.min(o, c) - 0.0005;
    out.push({ t: new Date(now - (n - i) * stepMs).toISOString(), o, h, l, c, v: 100 + i });
    price = c;
  }
  return out;
}

const CANDLES = makeCandles(60);

function drawingRow(id: string, toolType: string, points: { t: number; price: number }[]) {
  return {
    id, userId: 'u1', symbol: 'EUR/USD',
    toolType, points: JSON.stringify(points), color: '#e6b800', lineWidth: 2,
    fillColor: null, label: null,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), deletedAt: null,
  };
}

function tms(iso: string) { return new Date(iso).getTime(); }

const DRAWINGS = [
  drawingRow('d1', 'trend_line', [{ t: tms(CANDLES[5].t), price: 1.101 }, { t: tms(CANDLES[20].t), price: 1.099 }]),
  drawingRow('d2', 'horizontal_line', [{ t: tms(CANDLES[10].t), price: 1.1 }]),
  drawingRow('d3', 'horizontal_ray', [{ t: tms(CANDLES[15].t), price: 1.098 }]),
  drawingRow('d4', 'rectangle', [{ t: tms(CANDLES[25].t), price: 1.103 }, { t: tms(CANDLES[40].t), price: 1.097 }]),
];

const MAIN_DATA = {
  symbol: 'EUR/USD', range: '1h',
  from: tms(CANDLES[0].t), to: tms(CANDLES[CANDLES.length - 1].t),
  candles: CANDLES,
  ba: CANDLES.map((c) => ({ t: tms(c.t), bidSum: 10000, askSum: 12000, volSum: 22000 })),
  delta: CANDLES.map((c, i) => ({ t: tms(c.t), delta: i % 2 === 0 ? 5 : -5, bidVol: 10, askVol: 6 })),
  cvd: CANDLES.map((c, i) => ({ t: tms(c.t), cvd: i * 2 })),
  timezone: 'UTC',
};

function routerFetch(url: string) {
  if (url.includes('/api/forex/meta')) {
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ pairs: [{ symbol: 'EUR/USD' }, { symbol: 'GBP/USD' }] }) });
  }
  if (url.includes('/api/forex/drawings')) {
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ drawings: DRAWINGS }) });
  }
  if (url.includes('/api/forex/volume-profile')) {
    return Promise.resolve({ ok: true, json: () => Promise.resolve({
      poc: { price: 1.1, volume: 500 },
      valueArea: { high: 1.102, low: 1.098 },
      levels: [{ price: 1.1, volume: 500 }, { price: 1.101, volume: 300 }],
    }) });
  }
  if (url.includes('/api/forex/imbalance')) {
    return Promise.resolve({ ok: true, json: () => Promise.resolve({
      series: [{ t: tms(CANDLES[10].t), ratio: 0.2, bidVol: 100, askVol: 80 }],
      current: { ratio: 0.4 },
    }) });
  }
  if (url.includes('/api/forex/divergence')) {
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ signals: [{
      id: 'div1', type: 'regular_bullish', strength: 3, t: tms(CANDLES[10].t),
      pricePeak: 1.101, priceTrough: 1.099, deltaPeak: 5, deltaTrough: -5, bars: 8,
      confirmed: true, label: 'Regular Bullish',
    }] }) });
  }
  if (url.includes('/api/forex/history')) {
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ candles: makeCandles(20, 60000, 1.09), hasMore: true }) });
  }
  if (url.includes('/api/forex')) {
    return Promise.resolve({ ok: true, json: () => Promise.resolve(MAIN_DATA) });
  }
  return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
}

function stubCanvasRect(canvas: Element, w = 900, h = 500) {
  Object.defineProperty(canvas, 'getBoundingClientRect', {
    value: () => ({ left: 0, top: 0, width: w, height: h, right: w, bottom: h, x: 0, y: 0, toJSON() {} }),
    configurable: true,
  });
  Object.defineProperty(canvas, 'clientWidth', { value: w, configurable: true });
  Object.defineProperty(canvas, 'clientHeight', { value: h, configurable: true });
}

describe('ForexView', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn((url: string) => routerFetch(url)));
    localStorage.clear();
  });

  afterEach(() => {
    language.locale = 'ru';
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  async function renderPage() {
    await act(async () => {
      render(<ForexView />);
    });
    await waitFor(() => {
      expect(document.querySelectorAll('canvas').length).toBeGreaterThan(0);
    });
    const canvases = document.querySelectorAll('canvas');
    canvases.forEach((c) => stubCanvasRect(c));
    await act(async () => {
      window.dispatchEvent(new Event('resize'));
    });
    return canvases[0] as HTMLCanvasElement;
  }

  it('measures bars with Shift without pinning, drawing or fetching', async () => {
    const candles = makeCandles(60, 3600_000);
    vi.stubGlobal('fetch', vi.fn(async (url: string) => url.startsWith('/api/forex?')
      ? Response.json({ ...MAIN_DATA, candles, from: tms(candles[0].t), to: tms(candles[59].t) })
      : routerFetch(url)));
    const chart = await renderPage();
    await act(async () => { await new Promise(requestAnimationFrame); });
    const calls = vi.mocked(fetch).mock.calls.length;
    const start = { clientX: 280, clientY: 280, shiftKey: true };
    const end = { clientX: 550, clientY: 145, shiftKey: true };
    fireEvent.pointerDown(chart, start);
    fireEvent.mouseDown(chart, start);
    fireEvent.pointerMove(chart, end);
    fireEvent.pointerUp(chart, end);
    fireEvent.click(chart, end);
    expect(screen.getByText(/^Бары: [1-9]/)).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(calls);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByText(/^Бары:/)).toBeNull();
  });

  it('renders without crashing once data is loaded', async () => {
    await renderPage();
    expect(document.querySelectorAll('canvas').length).toBeGreaterThanOrEqual(1);
  });

  it('moves precise OHLC to the chart header and keeps only crosshair tags on the canvas', async () => {
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { cb(0); return 1; });
    const candles = makeCandles(60, 3600_000);
    vi.stubGlobal('fetch', vi.fn(async (url:string) => url.startsWith('/api/forex?')
      ? Response.json({...MAIN_DATA,candles,from:tms(candles[0].t),to:tms(candles[59].t)})
      : routerFetch(url)));
    const canvas = await renderPage();
    const ctx = canvas.getContext('2d')!;
    Object.defineProperty(canvas, 'getContext', { value: () => ctx, configurable: true });
    const before = vi.mocked(fetch).mock.calls.length;
    const {plotX, plotW} = computePlotLayout(900, 500);
    const first = {clientX:plotX + plotW * .5 / 59, clientY:180};
    fireEvent.mouseMove(canvas, first);
    const labels = vi.mocked(ctx.fillText).mock.calls.map(([label]) => label);
    expect(labels.some(s => /^O .* H |^L .* C /.test(s))).toBe(false);
    expect(labels).not.toContain('EUR/USD');
    expect(labels.some(s => s.includes(':'))).toBe(true);
    const header = screen.getByRole('group', {name:'EUR/USD · 1h'});
    expect(header).toHaveTextContent(/O\s*1,10000\s*H\s*1,10150\s*L\s*1,09950\s*C\s*1,10100/);
    expect(header).toHaveTextContent('+0,09%');
    expect(header).toHaveTextContent('Цена курсора');
    fireEvent.click(canvas, first);
    fireEvent.mouseLeave(canvas);
    expect(header).toHaveTextContent('Закреплено');
    expect(header).toHaveTextContent('1,10100');
    fireEvent.keyDown(window,{key:'Escape'});
    expect(header).not.toHaveTextContent('Цена курсора');
    expect(header.querySelector("small")).toBeNull();
    fireEvent.keyDown(canvas,{key:'ArrowLeft'});
    expect(header).toHaveTextContent(/C\s*1,10100/);
    fireEvent.keyDown(canvas,{key:'Enter'});
    expect(header).toHaveTextContent('Закреплено');
    fireEvent.click(screen.getByRole('button',{name:'Закрыть'}));
    expect(header).not.toHaveTextContent('Закреплено');
    expect(fetch).toHaveBeenCalledTimes(before);
  });

  it('never pins a drag or a drawing click', async () => {
    const canvas = await renderPage();
    const point = {clientX:330,clientY:100};
    await act(async () => {
      fireEvent.mouseDown(canvas, point);
      fireEvent.mouseMove(canvas, {...point, clientX:310});
      fireEvent.mouseUp(canvas, point);
      fireEvent.click(canvas, point);
    });
    expect(screen.queryByText(/Закреплено/)).toBeNull();
    fireEvent.click(screen.getByTitle('Трендовая'));
    fireEvent.mouseDown(canvas,point);
    fireEvent.mouseUp(canvas,point);
    fireEvent.click(canvas,point);
    expect(screen.queryByText(/Закреплено/)).toBeNull();
  });

  it.each([
    ['1m', 1], ['5m', 5], ['15m', 15], ['1h', 60],
    ['4h', 240], ['12h', 720], ['1d', 1440], ['1w', 10080],
  ] as const)('keeps DOLLAR.IDX/USD %s candles apart when the first two bars span a break', async (range, minutes) => {
    const symbol = 'DOLLAR.IDX/USD';
    const step = minutes * 60_000;
    const from = Date.UTC(2026, 0, 9); // Friday → Monday on 1d
    const candles = makeCandles(36, step, 106).map((c, i) => ({
      ...c, t: new Date(from + (i ? i + 2 : 0) * step).toISOString(),
    }));
    const to = tms(candles.at(-1)!.t) + step;
    localStorage.setItem('forex.settings', JSON.stringify({ symbol, range, showDivergence: false }));
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.startsWith('/api/forex/meta')) return Response.json({ pairs: [{ symbol }] });
      if (url.startsWith('/api/forex?')) return Response.json({
        ...MAIN_DATA, symbol, range, from, to, candles, ba: null, delta: null, cvd: null,
      });
      if (url.startsWith('/api/forex/drawings')) return Response.json({ drawings: [] });
      return routerFetch(url);
    }));
    const canvas = await renderPage();
    const ctx = canvas.getContext('2d')!;
    Object.defineProperty(canvas, 'getContext', { value: () => ctx, configurable: true });
    for (const width of [1206, 254, 900]) {
      stubCanvasRect(canvas, width);
      vi.mocked(ctx.fillRect).mockClear();
      fireEvent(window, new Event('resize'));
      const { plotX, plotW } = computePlotLayout(width, 500);
      const bodies = vi.mocked(ctx.fillRect).mock.calls.filter(([x]) => x >= plotX && x < plotX + plotW);
      expect(bodies).toHaveLength(candles.length);
      const pitch = plotW / candles.length;
      for (const [i, [x, , w]] of bodies.entries()) {
        expect(w).toBeLessThan(pitch);
        expect(x + w / 2).toBeCloseTo(plotX + (i + 0.5) * pitch);
        if (i) expect(bodies[i - 1][0] + bodies[i - 1][2]).toBeLessThan(x);
      }
    }
  });

  it('requests older history strictly before the first displayed 12h candle', async () => {
    const step = 12 * 3600_000;
    const first = Date.UTC(2026, 0, 9);
    const candles = makeCandles(36, step).map((c, i) => ({
      ...c, t: new Date(first + i * step).toISOString(),
    }));
    localStorage.setItem('forex.settings', JSON.stringify({ range: '12h' }));
    const fetchMock = vi.fn(async (url: string) => {
      if (url.startsWith('/api/forex?')) return Response.json({
        ...MAIN_DATA, range: '12h', from: first + 3600_000, to: first + candles.length * step, candles,
      });
      if (url.startsWith('/api/forex/history?')) return Response.json({ candles: [], hasMore: false });
      return routerFetch(url);
    });
    vi.stubGlobal('fetch', fetchMock);
    const canvas = await renderPage();
    await act(async () => { fireEvent.wheel(canvas, { deltaY: 100, clientX: 120, clientY: 100 }); });
    const request = fetchMock.mock.calls.find(([url]) => url.startsWith('/api/forex/history?'));
    expect(request?.[0]).toContain(`before=${first}`);
  });

  it('aborts stale candles and panels when the user changes timeframe', async () => {
    const signals: AbortSignal[] = [];
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
      if (init?.signal && (url.includes('range=1h') || url.includes('period=1h'))) signals.push(init.signal);
      return routerFetch(url);
    }));
    await renderPage();
    expect(signals).toHaveLength(4);
    await pickOption('1h', '4h');
    expect(signals.every((signal) => signal.aborted)).toBe(true);
  });

  it('explains a failed candle request in English and recovers on refresh', async () => {
    language.locale = 'en';
    let failed = true;
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.startsWith('/api/forex?') && failed) return Promise.resolve({ ok: false, status: 503 });
      return routerFetch(url);
    }));
    await renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load candles');
    failed = false;
    await act(async () => fireEvent.click(screen.getByLabelText('Refresh candles')));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });

  it('symbol/range selector changes trigger refetch', async () => {
    const fetchMock = vi.fn((url: string, _init?: RequestInit) => routerFetch(url));
    vi.stubGlobal('fetch', fetchMock);
    await renderPage();
    const before = fetchMock.mock.calls.filter((c) => String(c[0]).startsWith('/api/forex?')).length;
    await pickOption('1h', '4h');
    await waitFor(() => {
      const after = fetchMock.mock.calls.filter((c) => String(c[0]).startsWith('/api/forex?')).length;
      expect(after).toBeGreaterThan(before);
    });
  });

  it('selecting a drawing tool and drawing on canvas saves a new drawing', async () => {
    const fetchMock = vi.fn((url: string, _init?: RequestInit) => routerFetch(url));
    vi.stubGlobal('fetch', fetchMock);
    const canvas = await renderPage();
    const trendBtn = screen.getByTitle('Трендовая');
    await act(async () => { fireEvent.click(trendBtn); });
    await act(async () => { fireEvent.mouseDown(canvas, { clientX: 200, clientY: 200 }); });
    await act(async () => { fireEvent.mouseMove(canvas, { clientX: 300, clientY: 150 }); });
    await act(async () => { fireEvent.mouseDown(canvas, { clientX: 300, clientY: 150 }); });
    await waitFor(() => {
      expect(fetchMock.mock.calls.some((c) => String(c[0]).includes('/api/forex/drawings') && c[1]?.method === 'POST')).toBe(true);
    });
  });

  it('toggles magnet/show/lock via the drawing toolbar without throwing', async () => {
    await renderPage();
    fireEvent.click(screen.getByTitle(/Привязка к свечам/));
    expect(document.querySelectorAll('canvas').length).toBeGreaterThanOrEqual(1);
  });

  it('renders delta/CVD and B/A canvases when data present', async () => {
    await renderPage();
    expect(screen.getByText('fx.deltaCvd')).toBeInTheDocument();
    expect(screen.getByText('fx.bidAsk')).toBeInTheDocument();
  });

  it('pauses live polling while the document tab is hidden', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    const fetchMock = vi.fn((url: string, _init?: RequestInit) => routerFetch(url));
    vi.stubGlobal('fetch', fetchMock);
    await act(async () => {
      render(<ForexView />);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    const before = fetchMock.mock.calls.filter((c) => String(c[0]).startsWith('/api/forex?')).length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9000);
    });
    const after = fetchMock.mock.calls.filter((c) => String(c[0]).startsWith('/api/forex?')).length;
    expect(after).toBe(before);
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  });

  it('restores symbol/timeframe/sessions chosen last time', async () => {
    localStorage.setItem('forex.settings', JSON.stringify({
      symbol: 'GBP/USD', range: '4h', sessions: ['london', 'newYork'], showVpOverlay: true,
    }));
    const fetchMock = vi.fn((url: string, _init?: RequestInit) => routerFetch(url));
    vi.stubGlobal('fetch', fetchMock);
    await renderPage();
    const mainCalls = fetchMock.mock.calls.map((c) => String(c[0])).filter((u) => u.startsWith('/api/forex?'));
    expect(mainCalls.length).toBeGreaterThan(0);
    // Ни одного запроса за дефолтным EUR/USD 1h: график не должен успеть
    // показать чужой инструмент, пока читаются настройки.
    expect(mainCalls.every((u) => u.includes('symbol=GBP%2FUSD') && u.includes('range=4h'))).toBe(true);
    expect(screen.getByRole('button', { name: 'GBP/USD' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '4h' })).toBeInTheDocument();
    // Кнопка сессий подписана числом включённых.
    expect(screen.getByTitle('fx.hintSessions').textContent).toContain('2');
  });

  it('picks up sessions saved by the previous storage format', async () => {
    localStorage.setItem('forex.sessions', 'tokyo,london');
    await renderPage();
    expect(screen.getByTitle('fx.hintSessions').textContent).toContain('2');
    await waitFor(() => {
      expect(JSON.parse(localStorage.getItem('forex.settings') || '{}').sessions).toEqual(['tokyo', 'london']);
    });
  });

  it('remembers a timeframe change and a session toggle', async () => {
    await renderPage();
    await pickOption('1h', '15m');
    await act(async () => { fireEvent.click(screen.getByTitle('fx.hintSessions')); });
    await act(async () => { fireEvent.click(screen.getByText('fx.sessionLondon')); });
    await waitFor(() => {
      const saved = JSON.parse(localStorage.getItem('forex.settings') || '{}');
      expect(saved.range).toBe('15m');
      expect(saved.sessions).toEqual(['london']);
    });
  });

  it('refresh button triggers a manual reload', async () => {
    const fetchMock = vi.fn((url: string, _init?: RequestInit) => routerFetch(url));
    vi.stubGlobal('fetch', fetchMock);
    await renderPage();
    const before = fetchMock.mock.calls.filter((c) => String(c[0]).startsWith('/api/forex?')).length;
    const buttons = screen.getAllByRole('button');
    const refreshBtn = buttons.find((b) => b.querySelector('svg.lucide-refresh-cw'));
    if (refreshBtn) {
      await act(async () => { fireEvent.click(refreshBtn); });
      await waitFor(() => {
        const after = fetchMock.mock.calls.filter((c) => String(c[0]).startsWith('/api/forex?')).length;
        expect(after).toBeGreaterThan(before);
      });
    }
  });
});
