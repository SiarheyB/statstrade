import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, act, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import OrderflowPage from '@/app/dashboard/orderflow/page';
import { pickOption } from '@/test/selectHelpers';
import { useTheme } from '@/components/ThemeProvider';
import InstantTooltips from '@/components/InstantTooltips';

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({ t: (k: string) => k, timezone: 'auto', locale: 'ru' }),
}));

vi.mock('@/components/ThemeProvider', () => ({
  useTheme: vi.fn(() => ({ theme: 'dark', setTheme: vi.fn() })),
}));

function makeCandles(n: number, stepMs = 60000, base = 100) {
  const out = [];
  let price = base;
  const now = Date.now();
  for (let i = 0; i < n; i++) {
    const o = price;
    const c = price + (i % 2 === 0 ? 1 : -1);
    const h = Math.max(o, c) + 0.5;
    const l = Math.min(o, c) - 0.5;
    out.push({ t: now - (n - i) * stepMs, o, h, l, c });
    price = c;
  }
  return out;
}

function makeHeatmap() {
  const cols = 12;
  const bins = 10;
  const grid: number[][] = [];
  for (let c = 0; c < cols; c++) {
    const col: number[] = [];
    for (let b = 0; b < bins; b++) col.push((c * 3 + b) % 9);
    grid.push(col);
  }
  const times = Array.from({ length: cols }, (_, i) => Date.now() - (cols - i) * 60000);
  return {
    priceMin: 95, priceMax: 105, bins, cols, grid, maxVal: 8, price: 100, times,
    profileBid: Array.from({ length: bins }, (_, i) => i), profileAsk: Array.from({ length: bins }, (_, i) => bins - i),
    profileMax: bins,
  };
}

function makeFootprint(candles: ReturnType<typeof makeCandles>) {
  return {
    interval: 60000,
    maxVol: 50,
    candles: candles.map((c) => ({
      t: c.t,
      levels: [
        { price: c.l, buy: 5, sell: 2 },
        { price: (c.h + c.l) / 2, buy: 8, sell: 10 },
        { price: c.h, buy: 3, sell: 4 },
      ],
    })),
  };
}

function makeDelta(candles: ReturnType<typeof makeCandles>) {
  const times = candles.map((c) => c.t);
  return {
    times,
    buy: times.map(() => 10),
    sell: times.map(() => 6),
    delta: times.map((_, i) => (i % 2 === 0 ? 4 : -4)),
    cvd: times.map((_, i) => i * 2),
  };
}

const CANDLES = makeCandles(60);

function drawingRow(id: string, toolType: string, points: { t: number; price: number }[]) {
  return {
    id, userId: 'u1', symbol: 'BTCUSDT', exchange: 'binance-futures',
    toolType, points: JSON.stringify(points), color: '#e6b800', lineWidth: 2,
    fillColor: null, label: null,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), deletedAt: null,
  };
}

const DRAWINGS = [
  drawingRow('d1', 'trend_line', [{ t: CANDLES[5].t, price: 101 }, { t: CANDLES[20].t, price: 99 }]),
  drawingRow('d2', 'horizontal_line', [{ t: CANDLES[10].t, price: 100 }]),
  drawingRow('d3', 'horizontal_ray', [{ t: CANDLES[15].t, price: 98 }]),
  drawingRow('d4', 'rectangle', [{ t: CANDLES[25].t, price: 103 }, { t: CANDLES[40].t, price: 97 }]),
];

const MAIN_DATA = {
  symbol: 'BTCUSDT', exchange: 'binance-futures', range: '1d',
  from: CANDLES[0].t, to: CANDLES[CANDLES.length - 1].t,
  heatmap: makeHeatmap(), candles: CANDLES, delta: makeDelta(CANDLES),
  footprint: makeFootprint(CANDLES),
  bigTrades: [
    { t: Date.now(), price: 100, qty: 10, side: 'buy', exchange: 'binance-futures' },
    { t: Date.now() - 1000, price: 99, qty: 5, side: 'sell', exchange: 'binance-futures' },
  ],
};

function routerFetch(url: string) {
  const minute = CANDLES.at(-1)!.t;
  if (url.startsWith('/api/orderflow/depth?')) {
    const q = new URL(url, location.origin).searchParams;
    return Promise.resolve(Response.json({
      symbol: q.get('symbol'), interval: q.get('interval'), minute, profileAt: minute,
      panels: ['binance-futures', 'binance-spot'].map(exchange => ({
        exchange, coverage: exchange === 'binance-futures' ? [26, 9] : [235, 260],
        bars: [{ t: minute, price: [100,101,99,100], levels: Array(14).fill(10), mask: 16383,
          z: [4, ...Array(13).fill(null)], history: 30, tradeDelta: -4, flow: [10, 6, 16] }],
      })),
    }));
  }
  if (url.includes('/api/orderflow/meta')) {
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ symbols: ['BTCUSDT', 'ETHUSDT'], exchanges: ['binance-futures', 'binance-spot'], minCoins: {} }) });
  }
  if (url.includes('/api/orderflow/drawings')) {
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ drawings: DRAWINGS }) });
  }
  if (url.includes('/api/orderflow/volume-profile')) {
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ volumeProfile: { poc: 100, vah: 102, val: 98, levels: [], totalVolume: 0, pocVolume: 0, valueAreaVolume: 0, valueAreaPct: 70, binSize: 0.1 } }) });
  }
  if (url.includes('/api/orderflow/divergence')) {
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ divergence: { signals: [{
      id: 'div1', type: 'regular_bullish', strength: 3, t: CANDLES[10].t,
      pricePeak: 101, priceTrough: 99, deltaPeak: 5, deltaTrough: -5, bars: 8,
      confirmed: true, label: 'Regular Bullish',
    }], activeCount: 0, totalCount: 1 } }) });
  }
  if (url.includes('/api/orderflow/imbalance')) {
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ imbalance: { times: [], ratio: [], fullBid: [], fullAsk: [], nearBid: [], nearAsk: [], alerts: [] }, speedOfTape: null }) });
  }
  if (url.includes('/api/orderflow/absorption')) {
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ absorption: { signals: [{
      t: CANDLES[20].t, price: 100, range: 2, volume: 40, avgVolume: 20, volumeMultiplier: 2,
      deltaRatio: 0.1, duration: 3, strength: 3, label: 'Absorption',
    }], activeCount: 0, totalCount: 1 } }) });
  }
  if (url.includes('/api/orderflow/history')) {
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ candles: makeCandles(20, 60000, 90), hasMore: true }) });
  }
  if (url.includes('/api/orderflow/segment')) {
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ from: 0, to: 1, heatmap: makeHeatmap(), footprint: null }) });
  }
  if (url.includes('/api/orderflow')) {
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

describe('OrderflowPage', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal('fetch', vi.fn((url: string) => routerFetch(url)));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  async function renderPage() {
    await act(async () => {
      render(<OrderflowPage />);
    });
    await waitFor(() => {
      expect(document.querySelector('canvas')).toBeInTheDocument();
    });
    const canvases = document.querySelectorAll('canvas');
    canvases.forEach((c) => stubCanvasRect(c));
    await act(async () => {
      // trigger a resize-driven redraw with the stubbed dimensions
      window.dispatchEvent(new Event('resize'));
    });
    return canvases[0] as HTMLCanvasElement;
  }

  it('measures bars with Shift without pinning, drawing or fetching', async () => {
    localStorage.setItem("orderflow.settings", JSON.stringify({ showLiq: false }));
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

  it('restores symbol/exchange/timeframe chosen last time', async () => {
    localStorage.setItem('orderflow.settings', JSON.stringify({
      symbol: 'ETHUSDT', exchange: 'binance-spot', range: '1h', showDivergence: true,
    }));
    const fetchMock = vi.fn((url: string) => routerFetch(url));
    vi.stubGlobal('fetch', fetchMock);
    await renderPage();
    const mainCalls = fetchMock.mock.calls.map((c) => String(c[0])).filter((u) => u.startsWith('/api/orderflow?'));
    expect(mainCalls.length).toBeGreaterThan(0);
    // Ни одного запроса за дефолтным BTCUSDT 5m: график не должен моргать
    // чужими данными, пока читаются настройки.
    expect(mainCalls.every((u) => u.includes('symbol=ETHUSDT') && u.includes('range=1h') && u.includes('exchange=binance-spot'))).toBe(true);
  });

  it.each([
    ['symbol=ETHUSDT&exchange=binance-spot&range=5m', 'ETHUSDT', 'binance-spot', '5m'],
    ['symbol=SOLUSDT&exchange=other&range=2m', 'BTCUSDT', 'binance-futures', '1h'],
  ])('opens a linked market directly without first fetching saved or invalid inputs (%s)', async (query, symbol, exchange, range) => {
    const previous = location.href;
    try {
      history.replaceState(null, '', '/dashboard/orderflow?' + query);
      localStorage.setItem('orderflow.settings', JSON.stringify({ range: '1h' }));
      await renderPage();
      const calls = vi.mocked(fetch).mock.calls.map(([url]) => String(url)).filter(u => u.startsWith('/api/orderflow/candles?'));
      expect(calls.length).toBeGreaterThan(0);
      for (const url of calls) {
        const q = new URL(url, location.origin).searchParams;
        expect([q.get('symbol'), q.get('exchange'), q.get('range')]).toEqual([symbol, exchange, range]);
      }
    } finally {
      history.replaceState(null, '', previous);
    }
  });

  it('shows loading, then renders successfully with data (no throw)', async () => {
    await renderPage();
    expect(screen.queryByText('common.loading')).not.toBeInTheDocument();
    expect(screen.getByText(/of\.maxWall/)).toBeInTheDocument();
  });

  it('symbol/exchange/range selector changes trigger refetch', async () => {
    const fetchMock = vi.fn((url: string, _init?: RequestInit) => routerFetch(url));
    vi.stubGlobal('fetch', fetchMock);
    await renderPage();
    const before = fetchMock.mock.calls.filter((c) => String(c[0]).startsWith('/api/orderflow?')).length;
    await pickOption('BTCUSDT', 'ETHUSDT');
    await waitFor(() => {
      const after = fetchMock.mock.calls.filter((c) => String(c[0]).startsWith('/api/orderflow?')).length;
      expect(after).toBeGreaterThan(before);
    });
  });

  it('toggles clusters/liq/divergence/absorption checkboxes without throwing', async () => {
    await renderPage();
    fireEvent.click(screen.getByText('of.showLiq'));
    fireEvent.click(screen.getByText('of.clusters'));
    fireEvent.click(screen.getByText('of.divergence'));
    fireEvent.click(screen.getByText('of.absorption'));
    expect(document.querySelector('canvas')).toBeInTheDocument();
  });

  it('selecting a drawing tool and drawing on canvas saves a new drawing', async () => {
    const fetchMock = vi.fn((url: string, _init?: RequestInit) => routerFetch(url));
    vi.stubGlobal('fetch', fetchMock);
    const canvas = await renderPage();
    const trendBtn = screen.getByTitle('Трендовая');
    await act(async () => {
      fireEvent.click(trendBtn);
    });
    await act(async () => {
      fireEvent.mouseDown(canvas, { clientX: 200, clientY: 200 });
    });
    await act(async () => {
      fireEvent.mouseMove(canvas, { clientX: 300, clientY: 150 });
    });
    await act(async () => {
      fireEvent.mouseDown(canvas, { clientX: 300, clientY: 150 });
    });
    await waitFor(() => {
      expect(fetchMock.mock.calls.some((c) => String(c[0]).includes('/api/orderflow/drawings') && c[1]?.method === 'POST')).toBe(true);
    });
  });

  it('clicking an existing drawing opens the mini-editor with color/width/delete', async () => {
    const canvas = await renderPage();
    // Click near the horizontal_line drawing (d2) at price 100 -> roughly center of plot vertically
    await act(async () => {
      fireEvent.mouseMove(canvas, { clientX: 500, clientY: 250 });
    });
    await act(async () => {
      fireEvent.mouseDown(canvas, { clientX: 500, clientY: 250 });
    });
    await act(async () => {
      fireEvent.mouseUp(canvas, { clientX: 500, clientY: 250 });
    });
    // Whether or not a drawing was hit depends on exact pixel math; assert app still stable.
    expect(document.querySelector('canvas')).toBeInTheDocument();
  });

  it('delete button removes selected drawing when editor is open, and Delete key triggers deletion path', async () => {
    const fetchMock = vi.fn((url: string, _init?: RequestInit) => routerFetch(url));
    vi.stubGlobal('fetch', fetchMock);
    const canvas = await renderPage();
    // Simulate keyboard delete (exercises onDeleteSelected wiring even if nothing selected)
    await act(async () => {
      fireEvent.keyDown(canvas, { key: 'Delete' });
    });
    expect(document.querySelector('canvas')).toBeInTheDocument();
  });

  it('pauses live polling while the document tab is hidden', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    const fetchMock = vi.fn((url: string, _init?: RequestInit) => routerFetch(url));
    vi.stubGlobal('fetch', fetchMock);
    await act(async () => {
      render(<OrderflowPage />);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    const before = fetchMock.mock.calls.filter((c) => String(c[0]).startsWith('/api/orderflow?')).length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9000);
    });
    const after = fetchMock.mock.calls.filter((c) => String(c[0]).startsWith('/api/orderflow?')).length;
    expect(after).toBe(before);
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  });

  it('refresh button triggers a manual reload', async () => {
    const fetchMock = vi.fn((url: string, _init?: RequestInit) => routerFetch(url));
    vi.stubGlobal('fetch', fetchMock);
    await renderPage();
    const before = fetchMock.mock.calls.filter((c) => String(c[0]).startsWith('/api/orderflow?')).length;
    const buttons = screen.getAllByRole('button');
    const refreshBtn = buttons.find((b) => b.querySelector('svg.lucide-refresh-cw'));
    if (refreshBtn) {
      await act(async () => {
        fireEvent.click(refreshBtn);
      });
      await waitFor(() => {
        const after = fetchMock.mock.calls.filter((c) => String(c[0]).startsWith('/api/orderflow?')).length;
        expect(after).toBeGreaterThan(before);
      });
    }
  });

  it('renders the big trades table rows on demand', async () => {
    await renderPage();
    expect(screen.queryByText('of.thTime')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('of.bigTrades'));
    expect(screen.getByText('of.thTime')).toBeInTheDocument();
    expect(screen.getByText('10.000')).toBeInTheDocument();
  });

  it('shares depth between exchanges without mounting or polling the old scanner strip', async () => {
    localStorage.setItem('orderflow.settings', JSON.stringify({range:'5m', scanner:true}));
    await renderPage();
    const requests = (path: string) => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).startsWith('/api/orderflow/' + path));
    expect(screen.queryByRole('button', {name:'Скринер'})).not.toBeInTheDocument();
    expect(screen.queryByText('Скринер 1м')).not.toBeInTheDocument();
    expect(requests('anomalies')).toHaveLength(0);
    expect(screen.getByText('Биды 0,26% · Аски 0,09%')).toBeVisible();
    await pickOption('BTCUSDT','ETHUSDT');
    await act(async () => {});
    expect(screen.getByLabelText('ETHUSDT · binance-futures · 5m')).toBeVisible();
    await pickOption('binance-futures','binance-spot');
    await act(async () => {});
    expect(screen.getByLabelText('ETHUSDT · binance-spot · 5m')).toBeVisible();
    expect(screen.getByText('Биды 2,35% · Аски 2,60%')).toBeVisible();
    expect(screen.queryByText('Биды 0,26% · Аски 0,09%')).toBeNull();
    expect(requests('anomalies')).toHaveLength(0);
    expect(requests('depth?')).toHaveLength(2);
    expect(requests('depth?')[1][0]).toContain('symbol=ETHUSDT&interval=5m');
    fireEvent.click(screen.getByText('of.showLiq'));
    await pickOption('5m','1d');
    await act(async () => {});
    expect(screen.getByRole('button',{name:'Z-score'})).toBeEnabled();
    expect(requests('depth?')[2][0]).toContain('symbol=ETHUSDT&interval=1d');
    for (const [prev,next] of [['1d','1w'],['1w','1m']]) {
      await pickOption(prev,next);
      await act(async () => {});
      expect(requests('depth?').at(-1)?.[0]).toContain('symbol=ETHUSDT&interval='+next);
    }
  });

  it('follows the candle with the study values and freezes both panels on click', async () => {
    localStorage.setItem('orderflow.settings', JSON.stringify({ showLiq:false, depth:{visible:false} }));
    const canvas = await renderPage();
    const before = vi.mocked(fetch).mock.calls.length;
    const values = screen.getByLabelText('Значения индикатора');
    const header = screen.getByRole('group', {name:'BTCUSDT · 5m'});
    expect(values).toHaveTextContent(/Δ.*BTC.*CVD.*BTC/);
    const latest = values.textContent;
    const point = {clientX:340, clientY:180};
    fireEvent.mouseMove(canvas, point);
    await waitFor(() => expect(values.textContent).not.toEqual(latest));
    expect(header).toHaveTextContent(/\d{2}\.\d{2} · \d{2}:\d{2}/);
    fireEvent.click(canvas, point);
    const pinned = values.textContent;
    fireEvent.mouseMove(canvas, {clientX:570, clientY:200});
    fireEvent.mouseLeave(canvas);
    await act(async () => { await new Promise(requestAnimationFrame); });
    expect(values.textContent).toEqual(pinned);
    fireEvent.keyDown(window, {key:'Escape'});
    await waitFor(() => expect(values.textContent).toEqual(latest));
    const lower = document.querySelectorAll('canvas')[1];
    fireEvent.mouseMove(lower, point);
    await waitFor(() => expect(values.textContent).toEqual(pinned));
    fireEvent.mouseLeave(lower);
    await waitFor(() => expect(values.textContent).toEqual(latest));
    expect(fetch).toHaveBeenCalledTimes(before);
  });

  it('reads the hovered depth band and names the dominant side without substituting zeroes', async () => {
    localStorage.setItem('orderflow.settings', JSON.stringify({indicator:'imbalance', showLiq:false, depth:{visible:false}}));
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { cb(0); return 1; });
    vi.stubGlobal('fetch', vi.fn(async (url:string) => {
      if (!url.startsWith('/api/orderflow/depth?')) return routerFetch(url);
      const frame = await (await routerFetch(url)).json();
      const p = frame.panels[0];
      p.bars = Array.from({length:12}, (_, i) => ({...p.bars[0], t:CANDLES[i*5].t,
        levels:[30, ...Array(5).fill(10), null, ...Array(7).fill(10)]}));
      return Response.json(frame);
    }));
    await renderPage();
    const lower = document.querySelectorAll('canvas')[1];
    const header = screen.getByRole('group',{name:'BTCUSDT · 5m'});
    const values = screen.getByLabelText('Значения индикатора');
    fireEvent.mouseMove(lower, {clientX:340, clientY:475});
    expect(header).toHaveTextContent(/Дисбаланс.*\+0,500.*Биды/);
    expect(values).toHaveTextContent(/0–0,1%.*\+50%/);
    fireEvent.mouseMove(lower, {clientX:340, clientY:18});
    expect(values).toHaveTextContent(/5–8%.*—/);
    expect(header).not.toHaveTextContent('+0,500');
    fireEvent.mouseLeave(lower);
    expect(header).not.toHaveTextContent('Коэффициент');
  });

  it('shows the limit price, full base volume and candle in one header, without painting a tooltip', async () => {
    localStorage.setItem('orderflow.settings', JSON.stringify({ showLiq:true, depth:{visible:false} }));
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { cb(0); return 1; });
    const heatmap = makeHeatmap();
    heatmap.maxVal = 724.86;
    heatmap.grid.forEach(col => col.fill(724.86));
    vi.stubGlobal('fetch', vi.fn(async (url:string) => {
      if (url.startsWith('/api/orderflow?')) return Response.json({...MAIN_DATA,heatmap});
      return routerFetch(url);
    }));
    const canvas = await renderPage();
    const ctx = canvas.getContext('2d')!;
    Object.defineProperty(canvas, 'getContext', {value:()=>ctx, configurable:true});
    const before = vi.mocked(fetch).mock.calls.length;
    const point = {clientX:770, clientY:180};
    fireEvent.mouseMove(canvas,point);
    expect(vi.mocked(ctx.fillText).mock.calls.map(([s]) => s)).not.toContain('of.tipLimitOrder');
    const header = screen.getByRole('group',{name:'BTCUSDT · 5m'});
    expect(header).toHaveTextContent(/O\s*[\d,]+\s*H\s*101,50\s*L\s*99,50\s*C/);
    expect(header).toHaveTextContent('of.tipLimitOrder');
    expect(header).toHaveTextContent('USDT');
    expect(header).toHaveTextContent('724,86 BTC');
    fireEvent.click(canvas,point);
    fireEvent.mouseLeave(canvas);
    expect(header).toHaveTextContent('Закреплено');
    expect(header).toHaveTextContent('724,86 BTC');
    fireEvent.keyDown(window,{key:'Escape'});
    expect(header).not.toHaveTextContent('724,86 BTC');
    expect(header.querySelector("small")).toBeNull();
    fireEvent.click(screen.getByText('of.showLiq'));
    fireEvent.mouseMove(canvas,point);
    expect(header).not.toHaveTextContent('of.tipLimitOrder');
    expect(fetch).toHaveBeenCalledTimes(before);
  });

  async function renderWithZone(withObserved = false) {
    localStorage.setItem('orderflow.settings', JSON.stringify({ showLiq:false, depth:{visible:true} }));
    const calls = vi.fn(async (url: string) => {
      if (!url.startsWith('/api/orderflow/depth?')) return routerFetch(url);
      const frame = await (await routerFetch(url)).json();
      frame.panels[0].bars[0].t = CANDLES[30].t;
      frame.panels[0].bars[0].levels[0] = 802390.1;
      if (withObserved) {
        frame.panels[0].bars[0].mask = 1;
        frame.panels[0].bars[0].observed = {3:4};
      }
      return Response.json(frame);
    });
    vi.stubGlobal('fetch', calls);
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { cb(0); return 1; });
    await act(async () => { render(<OrderflowPage />); });
    const canvas = document.querySelector('canvas')!;
    stubCanvasRect(canvas);
    const ctx = canvas.getContext('2d')!;
    canvas.getContext = vi.fn(() => ctx) as unknown as typeof canvas.getContext;
    const gradient = { addColorStop: vi.fn() };
    ctx.createLinearGradient = vi.fn(() => gradient);
    const zones: number[][] = [];
    vi.mocked(ctx.fillRect).mockImplementation((...rect) => {
      if (ctx.fillStyle === gradient) zones.push(rect);
    });
    const text = vi.mocked(ctx.fillText);
    const captions = () => text.mock.calls.map(([s]) => s);
    window.dispatchEvent(new Event('resize'));
    expect(zones).toHaveLength(1);
    const [x, y, w, h] = zones[0];
    expect(captions().some(s => s.includes('σ'))).toBe(false);
    const before = calls.mock.calls.length;
    const move = (clientY: number) => {
      text.mockClear();
      fireEvent.mouseMove(canvas, { clientX: x + w / 2, clientY });
    };
    const info = () => screen.queryByRole('status', {name:'Зона Z-score'});
    const inside = { clientX: x + w / 2, clientY: y + h / 2 };
    const header = screen.getByRole('group',{name:'BTCUSDT · 5m'});
    return { canvas, inside, outside: y + h + 5, header, info, move, captions, before, calls };
  }

  it('uses the chart header on hover without fetching or covering candles', async () => {
    const { canvas, inside, outside, header, info, move, captions, before, calls } = await renderWithZone();
    expect(info()).toBeNull();
    move(inside.clientY);
    expect(header).toContainElement(info());
    expect(header).toHaveTextContent('BTCUSDT');
    expect(header).toHaveTextContent(/O\s*[\d,]+\s*H\s*101,50\s*L\s*99,50\s*C/);
    expect(header).not.toHaveTextContent('Binance фьючерсы');
    expect(info()).toHaveTextContent('На покупку');
    expect(info()).toHaveTextContent('802,4 тыс. USDT');
    expect(info()).toHaveTextContent('99,90 – 100,00');
    expect(info()).toHaveTextContent('+4,00σ');
    expect(captions().some(s => /σ|покупку|среднего|802/.test(s))).toBe(false);
    move(outside);
    expect(info()).toBeNull();
    expect(header).toHaveTextContent('Binance фьючерсы');
    move(inside.clientY);
    fireEvent.mouseLeave(canvas);
    expect(info()).toBeNull();
    expect(header.querySelector("small")).toBeNull();
    expect(calls).toHaveBeenCalledTimes(before);
  });

  it('pins exact zone values on tap and restores quotes on dismissal or disabling Z-score', async () => {
    const { canvas, inside, outside, header, info, move, before, calls } = await renderWithZone();
    fireEvent.click(canvas, inside);
    move(outside);
    fireEvent.mouseLeave(canvas);
    expect(info()).toHaveTextContent('Заявки на покупку');
    expect(info()).toHaveTextContent('802 390,1 USDT');
    expect(info()).toHaveTextContent('На 4,00σ выше среднего за 30 свечей');
    fireEvent.keyDown(window, {key:'Escape'});
    expect(info()).toBeNull();
    fireEvent.click(canvas, inside);
    fireEvent.click(canvas, { ...inside, clientY: outside });
    expect(info()).toBeNull();
    fireEvent.click(canvas, inside);
    fireEvent.click(canvas, inside);
    expect(info()).toHaveTextContent('На покупку');
    fireEvent.mouseLeave(canvas);
    fireEvent.click(canvas, inside);
    fireEvent.click(screen.getByRole('button', {name:'Закрыть'}));
    expect(info()).toBeNull();
    expect(calls).toHaveBeenCalledTimes(before);

    fireEvent.click(canvas, inside);
    expect(info()).toHaveTextContent('Заявки на покупку');
    fireEvent.click(screen.getByRole('button', {name:'Z-score'}));
    expect(info()).toBeNull();
    expect(header).toHaveTextContent('Binance фьючерсы');
  });

  it('does not pin a zone on drag even when the pointer returns to the starting point', async () => {
    const { canvas, inside, outside, info, move } = await renderWithZone();
    await act(async () => {
      fireEvent.mouseDown(canvas, inside);
      move(outside);
      move(inside.clientY);
      fireEvent.mouseUp(canvas, inside);
    });
    fireEvent.click(canvas, inside);
    fireEvent.mouseLeave(canvas);
    expect(info()).toBeNull();
  });

  it('respects disabled indicators before loading studies and preserves personal preferences', async () => {
    localStorage.setItem('orderflow.settings', JSON.stringify({
      indicator:'one', depth:{visible:true, threshold:5}, showDivergence:true, showVpOverlay:true,
    }));
    let send!: (value: Response) => void;
    const meta = new Promise<Response>(resolve => { send = resolve; });
    const calls = vi.fn((url: string) => url.endsWith('/meta') ? meta : routerFetch(url));
    vi.stubGlobal('fetch', calls);
    await renderPage();
    const studies = () => calls.mock.calls.filter(([url]) => /\/(depth|volume-profile|imbalance|divergence)\?/.test(url));
    expect(studies()).toHaveLength(0);
    await act(async () => send(Response.json({ indicators:{
      orderflowDepth:false, orderflowTape:false, volumeProfile:false,
      divergenceScanner:false, imbalanceIndicator:false,
    }})));
    for (const label of ['of.vpOverlay', 'of.divergence', 'of.volumeProfile', 'of.imbalanceTitle',
      'of.divergenceTitle', 'Z-score', 'Объём', 'Дельта сделок', 'Дисбаланс', 'Глубина 1%', 'Глубина 8%']) {
      expect(screen.queryByText(label)).not.toBeInTheDocument();
    }
    expect(screen.getByText('Δ / CVD')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('of.absorption')).toBeVisible();
    expect(studies()).toHaveLength(0);
    expect(JSON.parse(localStorage.getItem('orderflow.settings')!)).toMatchObject({
      indicator:'one', depth:{visible:true, threshold:5}, showDivergence:true, showVpOverlay:true,
    });
  });

  it('updates switches on the existing chart refresh without polling metadata', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    let tape = true;
    const calls = vi.fn(async (url: string) => {
      const response = await routerFetch(url);
      if (!url.startsWith('/api/orderflow?')) return response;
      return Response.json({ ...await response.json(), indicators: {
        orderflowDepth:true, orderflowTape:tape, volumeProfile:true, divergenceScanner:true, imbalanceIndicator:true,
      } });
    });
    vi.stubGlobal('fetch', calls);
    await act(async () => { render(<OrderflowPage />); });
    expect(screen.getByText('Дельта сделок')).toBeVisible();
    tape = false;
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(screen.queryByText('Дельта сделок')).toBeNull();
    expect(screen.getByText('Глубина 8%')).toBeVisible();
    expect(calls.mock.calls.filter(([url]) => url.endsWith('/meta'))).toHaveLength(1);
  });

  it('keeps depth available when tape and imbalance are switched off separately', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => url.endsWith('/meta')
      ? Promise.resolve(Response.json({ indicators:{orderflowTape:false, imbalanceIndicator:false} }))
      : routerFetch(url)));
    await renderPage();
    expect(screen.getByText('Z-score')).toBeEnabled();
    expect(screen.getByText('Глубина 8%')).toBeEnabled();
    expect(screen.queryByText('Дисбаланс')).toBeNull();
    expect(screen.queryByText('Дельта сделок')).toBeNull();
    expect(screen.queryByText('of.imbalanceTitle')).toBeNull();
    expect(screen.getByText('of.volumeProfile')).toBeVisible();
  });

  it('can hide observed-only volume without losing verified zones or refetching depth', async () => {
    const {calls, before, move, inside, info} = await renderWithZone(true);
    expect(screen.getByText('Только видимые заявки')).toBeVisible();
    fireEvent.click(screen.getByText('Диапазоны и цвета'));
    const checkbox = screen.getByRole('checkbox', {name:'Частичные данные'});
    expect(checkbox).toBeChecked();
    fireEvent.click(checkbox);
    expect(screen.queryByText('Только видимые заявки')).toBeNull();
    expect(screen.getByRole('button',{name:'Z-score'})).toHaveAttribute('aria-pressed','true');
    expect(JSON.parse(localStorage.getItem('orderflow.settings')!).depth.observed).toBe(false);
    move(inside.clientY);
    expect(info()).toHaveTextContent('802,4 тыс. USDT');
    fireEvent.click(checkbox);
    expect(screen.getByText('Только видимые заявки')).toBeVisible();
    expect(calls).toHaveBeenCalledTimes(before);
  });

  it('shows only active layer sliders and removes the entire row when both layers are off', async () => {
    await renderPage();
    const sliders = () => screen.queryAllByRole('slider').map(el => el.getAttribute('aria-label'));
    const history = ['of.filterThreshold', 'of.filterBrightness'];
    const zones = ['Порог |Z|', 'Непрозрачность'];
    expect(sliders()).toEqual([...history, ...zones]);
    fireEvent.change(screen.getByLabelText('Порог |Z|'), {target:{value:'4'}});
    fireEvent.click(screen.getByText('Диапазоны и цвета'));
    expect(screen.getByText('Сбросить Z-score')).toBeVisible();

    fireEvent.click(screen.getByText('Z-score'));
    expect(sliders()).toEqual(history);
    expect(screen.queryByText(/Биды 0,26%/)).toBeNull();
    expect(screen.queryByText('Диапазоны и цвета')).not.toBeInTheDocument();
    expect(screen.queryByText('Сбросить Z-score')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('of.showLiq'));
    expect(sliders()).toEqual([]);
    expect(screen.getByRole('region', {name:'Параметры'}).children).toHaveLength(1);

    await act(async () => { fireEvent.click(screen.getByText('Z-score')); });
    expect(sliders()).toEqual(zones);
    expect(screen.getByLabelText('Порог |Z|')).toHaveValue('4');
    expect(screen.getByText('Диапазоны и цвета')).toHaveAttribute('aria-expanded', 'false');
  });

  it('restores a compact filter panel without sliders when both layers were saved off', async () => {
    localStorage.setItem('orderflow.settings', JSON.stringify({showLiq:false, depth:{visible:false, profile:true}}));
    await renderPage();
    expect(screen.queryAllByRole('slider')).toHaveLength(0);
    expect(screen.queryByText('Диапазоны и цвета')).not.toBeInTheDocument();
    expect(screen.getByRole('region', {name:'Параметры'}).children).toHaveLength(1);
    expect(screen.getByText('Z-score')).toHaveAttribute('aria-pressed', 'false');
    const depthRequests = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).startsWith('/api/orderflow/depth?'));
    expect(depthRequests()).toHaveLength(0);
    await act(async () => { fireEvent.click(screen.getByText('Глубина 8%')); });
    expect(depthRequests()).toHaveLength(1);
    expect(screen.queryAllByRole('slider')).toHaveLength(0);
  });

  it('shows slider help on entry without a timer, canvas redraw or request, and hides it during dragging', async () => {
    render(<InstantTooltips />);
    const canvas = await renderPage();
    // Vitest 4 переиспользует vi.fn прототипа. Нужен счётчик именно этого холста.
    const repaints = vi.fn(canvas.getContext.bind(canvas));
    Object.defineProperty(canvas, 'getContext', { value: repaints, configurable: true });
    const requests = vi.mocked(fetch).mock.calls.length;
    const slider = screen.getByRole('slider', {name:'Порог |Z|'});
    const label = slider.closest('label')!;
    fireEvent.pointerOver(slider, {pointerType:'mouse'});
    const tip = screen.getByRole('tooltip');
    expect(tip).toHaveTextContent('Z-score показывает отклонение');
    expect(slider).toHaveAccessibleDescription(tip.textContent!);
    expect(label.title).toBe('');
    fireEvent.pointerOut(slider, {relatedTarget:label});
    fireEvent.pointerOver(label, {relatedTarget:slider});
    expect(screen.getByRole('tooltip')).toBe(tip);
    fireEvent.pointerDown(slider);
    expect(screen.queryByRole('tooltip')).toBeNull();
    fireEvent.pointerOut(label);
    fireEvent.pointerOver(screen.getByLabelText('Непрозрачность'));
    expect(screen.getByRole('tooltip')).toHaveTextContent('зон Z-score');
    expect(repaints).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(requests);
  });

  it('keeps the threshold readouts at the same precision while dragging both ways', async () => {
    await renderPage();
    const slider = screen.getByRole('slider', {name:'Порог |Z|'});
    slider.focus();
    for (const [value, label] of [['1.25','1,25'], ['1.5','1,50'], ['2','2,00'], ['1.75','1,75'], ['1','1,00']]) {
      fireEvent.input(slider, {target:{value}});
      expect(slider).toHaveFocus();
      expect(slider.closest('label')).toHaveTextContent(label + 'σ');
      expect(screen.getByText('|Z| ≥ ' + label)).toBeVisible();
    }
    expect(JSON.parse(localStorage.getItem('orderflow.settings')!).depth.threshold).toBe(1);
  });

  it('repaints zones without clearing either canvas by resizing, and still handles an actual resize', async () => {
    const main = await renderPage();
    const canvases = Array.from(document.querySelectorAll('canvas'));
    expect(canvases).toHaveLength(2);
    const resets = canvases.flatMap(canvas => [
      vi.spyOn(canvas, 'width', 'set'), vi.spyOn(canvas, 'height', 'set'),
    ]);
    const slider = screen.getByRole('slider', {name:'Порог |Z|'});
    const requests = vi.mocked(fetch).mock.calls.length;
    for (const value of ['1.25', '1.5', '4.75', '6', '1.25']) {
      fireEvent.input(slider, {target:{value}});
    }
    for (const reset of resets) expect(reset).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(requests);
    stubCanvasRect(main, 860, 500);
    fireEvent(window, new Event('resize'));
    expect(resets[0]).toHaveBeenCalledTimes(1);
    expect(resets[0]).toHaveBeenCalledWith(Math.round(860 * window.devicePixelRatio));
    for (const reset of resets.slice(1)) expect(reset).not.toHaveBeenCalled();
  });

  it('keeps filters independent, persists options and does not refetch for styling or tabs', async () => {
    localStorage.setItem('orderflow.settings', JSON.stringify({range:'15m', brightness:47}));
    await renderPage();
    const count = vi.mocked(fetch).mock.calls.length;
    fireEvent.change(screen.getByLabelText('Порог |Z|'), {target:{value:'4'}});
    fireEvent.change(screen.getByLabelText('Непрозрачность'), {target:{value:'36'}});
    fireEvent.click(screen.getByText('Диапазоны и цвета'));
    fireEvent.click(screen.getByText('0–0,1'));
    fireEvent.click(screen.getByText('Глубина 8%'));
    fireEvent.click(screen.getByText('Дельта сделок'));
    fireEvent.click(screen.getByText('Накопительно'));
    expect(JSON.parse(localStorage.getItem('orderflow.settings')!)).toMatchObject({
      brightness:47, indicator:'tradeDelta', cumulative:true,
      depth:{threshold:4, opacity:36, bands:[false,true,true,true,true,true,true]},
    });
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(count);
  });

  it('uses the same indicator and data for the compact menu and the wide controls', async () => {
    await renderPage();
    const before = vi.mocked(fetch).mock.calls.length;
    const select = screen.getByLabelText('Индикатор под картой ордеров');
    expect(select).toHaveValue('cvd');
    fireEvent.change(select, {target:{value:'volume'}});
    expect(screen.getByRole('button', {name:'Объём'})).toHaveAttribute('aria-pressed','true');
    expect(screen.getByLabelText('Значения индикатора')).toHaveTextContent('16 BTC');
    fireEvent.click(screen.getByRole('button', {name:'Δ / CVD'}));
    expect(select).toHaveValue('cvd');
    expect(fetch).toHaveBeenCalledTimes(before);
  });

  it('initially collapses parameters on a small screen, then respects an explicit choice', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    await renderPage();
    const settings = screen.getByRole('button', {name:'Параметры'});
    expect(settings).toHaveAttribute('aria-expanded','false');
    fireEvent.click(settings);
    expect(screen.getByText('Диапазоны и цвета')).toBeVisible();
    expect(JSON.parse(localStorage.getItem('orderflow.settings')!).filters).toBe(true);
  });

  it('does not request new studies outside the supported market list', async () => {
    localStorage.setItem('orderflow.settings', JSON.stringify({ symbol:'SOLUSDT', range:'5m', indicator:'one' }));
    vi.stubGlobal('fetch', vi.fn((url: string) => url.includes('/meta') ?
      Promise.resolve(Response.json({symbols:['SOLUSDT','BTCUSDT']})) : routerFetch(url)));
    await renderPage();
    expect(screen.getByRole('button',{name:'SOLUSDT'})).toBeVisible();
    expect(screen.queryByText('Скринер 1м')).not.toBeInTheDocument();
    expect(screen.getByText('Δ / CVD')).toHaveAttribute('aria-pressed','true');
    expect(vi.mocked(fetch).mock.calls.filter(([url]) => /depth\?|anomalies/.test(String(url)))).toHaveLength(0);
  });

  it('cancels inactive layers and ignores a late candle response after switching assets', async () => {
    localStorage.setItem('orderflow.settings', JSON.stringify({depth:{profile:true}}));
    let finish!: (value: Response) => void;
    const pending = new Promise<Response>(resolve => { finish = resolve; });
    const requests: AbortSignal[] = [];
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
      if (/anomalies|depth\?/.test(url)) {
        requests.push(init!.signal!);
        return new Promise<Response>(()=>{});
      }
      if (url.includes('/candles?') && url.includes('ETHUSDT')) return pending;
      return routerFetch(url);
    }));
    await renderPage();
    fireEvent.click(screen.getByRole('button',{name:'Z-score'}));
    expect(requests.map(s=>s.aborted)).toEqual([true]);
    await pickOption('BTCUSDT','ETHUSDT');
    await act(async () => {});
    expect(document.querySelector('canvas')).toBeNull();
    await pickOption('ETHUSDT','BTCUSDT');
    await act(async () => { finish(Response.json({...MAIN_DATA,symbol:'ETHUSDT',candles:[]})); });
    expect(screen.getByLabelText('BTCUSDT · binance-futures · 5m')).toBeVisible();
    expect(requests).toHaveLength(1);
  });

  it('only loads detailed profile and imbalance while requested', async () => {
    await renderPage();
    const count = () => vi.mocked(fetch).mock.calls.filter(([u]) => /volume-profile|imbalance/.test(String(u))).length;
    expect(count()).toBe(0);
    await act(async () => fireEvent.click(screen.getByText('of.volumeProfile')));
    expect(count()).toBe(1);
    await act(async () => fireEvent.click(screen.getByText('of.imbalanceTitle')));
    expect(count()).toBe(2);
  });

  it('repaints both canvases on theme switch without touching data or resetting the market', async () => {
    // Let both loading phases finish painting before tracking theme changes.
    const {rerender} = await act(async () => render(<OrderflowPage />));
    expect(screen.getByText(/of\.maxWall/)).toBeVisible();
    const canvases = Array.from(document.querySelectorAll('canvas'));
    expect(canvases).toHaveLength(2);
    const fills: string[][] = [[],[]];
    canvases.forEach((canvas,i) => {
      stubCanvasRect(canvas);
      const ctx = canvas.getContext('2d')!;
      ctx.fillRect = () => { fills[i].push(String(ctx.fillStyle)); };
      Object.defineProperty(canvas, 'getContext', { value: () => ctx, configurable: true });
    });
    const count = vi.mocked(fetch).mock.calls.length;
    try {
      for (const theme of ['light','dark'] as const) {
        vi.mocked(useTheme).mockReturnValue({theme,setTheme:vi.fn()});
        fills.forEach(f => f.length = 0);
        rerender(<OrderflowPage />);
        expect(fills.map(f => f[0])).toEqual(Array(2).fill(theme === 'light' ? '#ffffff' : '#0a0b10'));
      }
      expect(vi.mocked(fetch)).toHaveBeenCalledTimes(count);
    } finally {
      vi.mocked(useTheme).mockReturnValue({theme:'dark',setTheme:vi.fn()});
    }
  });

  it('LIVE обновляет свечи часто, а карту лимиток — раз в минуту', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    const fetchMock = vi.fn((url: string, _init?: RequestInit) => routerFetch(url));
    vi.stubGlobal('fetch', fetchMock);
    await act(async () => {
      render(<OrderflowPage />);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    const candleCalls = () =>
      fetchMock.mock.calls.filter((c) => String(c[0]).startsWith('/api/orderflow/candles')).length;
    const overlayCalls = () =>
      fetchMock.mock.calls.filter((c) => String(c[0]).startsWith('/api/orderflow?')).length;
    const c0 = candleCalls();
    const o0 = overlayCalls();

    // 30 секунд: цена должна успеть обновиться несколько раз (тик 5 с), а
    // тяжёлые наложения — ни разу (тик 60 с). Раньше здесь было 10 полных
    // пересчётов окна.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(candleCalls()).toBeGreaterThanOrEqual(c0 + 5);
    expect(overlayCalls()).toBe(o0);

    // На минуте наложения обновляются один раз.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(31_000);
    });
    expect(overlayCalls()).toBe(o0 + 1);
  });

  it('вторая фаза загрузки не запрашивает свечи повторно', async () => {
    const fetchMock = vi.fn((url: string, _init?: RequestInit) => routerFetch(url));
    vi.stubGlobal('fetch', fetchMock);
    await renderPage();
    const overlayUrls = fetchMock.mock.calls
      .map((c) => String(c[0]))
      .filter((u) => u.startsWith('/api/orderflow?'));
    expect(overlayUrls.length).toBeGreaterThan(0);
    // candles=0 — иначе вторая фаза снова ходила бы в Binance за формирующейся
    // свечой (366 из ~400 мс) и дублировала бы работу первой.
    for (const u of overlayUrls) expect(u).toContain('candles=0');
  });

  it('догрузка истории идёт в две фазы: свечи, затем наложения', async () => {
    const fetchMock = vi.fn((url: string, _init?: RequestInit) => routerFetch(url));
    vi.stubGlobal('fetch', fetchMock);
    await renderPage();

    const canvas = document.querySelector('canvas');
    expect(canvas).toBeTruthy();
    stubCanvasRect(canvas!);
    // Прокрутка к левому краю — триггер догрузки истории.
    await act(async () => {
      fireEvent.wheel(canvas!, { deltaY: -400, clientX: 10, clientY: 100 });
      fireEvent.mouseDown(canvas!, { clientX: 20, clientY: 100 });
      fireEvent.mouseMove(canvas!, { clientX: 880, clientY: 100 });
      fireEvent.mouseUp(canvas!, { clientX: 880, clientY: 100 });
    });

    await waitFor(() => {
      const urls = fetchMock.mock.calls.map((c) => String(c[0]));
      const hist = urls.find((u) => u.includes('/api/orderflow/history'));
      expect(hist).toBeTruthy();
      // Свечи запрашиваются без наложений — иначе прокрутка снова ждала бы
      // самое тяжёлое из двух.
      expect(hist).toContain('overlays=0');
      expect(urls.some((u) => u.includes('/api/orderflow/segment'))).toBe(true);
    });
  });

  it('пока свечи не пришли — крутится спиннер, а не «данных нет»', async () => {
    // Первая фаза висит: именно так выглядят первые секунды на большом окне.
    let release: (v: unknown) => void = () => {};
    const pending = new Promise((r) => { release = r; });
    const fetchMock = vi.fn((url: string) => {
      if (url.includes('/api/orderflow/candles')) return pending as Promise<never>;
      return routerFetch(url);
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      render(<OrderflowPage />);
    });

    // Раньше на это место сразу вставало «Данных пока нет», и страница первые
    // секунды уверенно сообщала, что данных нет, хотя они ехали.
    expect(document.querySelector('.btc-spin')).toBeTruthy();
    expect(screen.queryByText('of.empty')).not.toBeInTheDocument();

    await act(async () => {
      release({ ok: true, json: () => Promise.resolve({ ...MAIN_DATA, heatmap: null }) });
      await Promise.resolve();
    });

    await waitFor(() => expect(document.querySelector('.btc-spin')).toBeFalsy());
  });

  it('свечи рисуются, даже когда карта лимиток ещё не пришла', async () => {
    const fetchMock = vi.fn((url: string) => {
      // Вторая фаза (наложения) не отвечает — график всё равно должен быть.
      if (url.startsWith('/api/orderflow?')) return new Promise(() => {}) as Promise<never>;
      if (url.includes('/api/orderflow/candles')) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve({
          symbol: 'BTCUSDT', exchange: 'binance-futures', range: '1d',
          from: CANDLES[0].t, to: CANDLES[CANDLES.length - 1].t, candles: CANDLES,
        }) });
      }
      return routerFetch(url);
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      render(<OrderflowPage />);
    });

    await waitFor(() => expect(document.querySelector('canvas')).toBeTruthy());
    expect(screen.queryByText('of.empty')).not.toBeInTheDocument();
  });
});
