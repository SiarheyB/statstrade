import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import TradesPage from "../page";
import { pickOption } from "@/test/selectHelpers";
import type { SerializedTrade } from "@/lib/types";

vi.mock("@/lib/i18n/provider", () => ({
  useI18n: () => ({
    t: (k: string, params?: Record<string, unknown>) =>
      params ? `${k}:${JSON.stringify(params)}` : k,
    locale: "ru",
    timezone: "auto",
    setLocale: vi.fn(),
    setTimezone: vi.fn(),
  }),
}));

const mockSyncAll = vi.fn();
let syncState = { anySyncing: false, completedAt: 0 };
vi.mock("@/components/SyncProvider", () => ({
  useSync: () => ({
    anySyncing: syncState.anySyncing,
    completedAt: syncState.completedAt,
    syncAll: mockSyncAll,
  }),
}));

vi.mock("@/components/charts.lazy", () => ({
  TradeChart: () => <div>mocked-trade-chart</div>,
}));
// Ячейка со скриншотом: кнопка «посмотреть» есть только там, где картинка
// реально загружена (как и в настоящем компоненте).
vi.mock("@/components/TradeImageCell", () => ({
  default: ({ imageUrl, onPreview }: { imageUrl: string | null; onPreview: (url: string) => void }) =>
    imageUrl ? (
      <button onClick={() => onPreview(imageUrl)}>смотреть {imageUrl}</button>
    ) : (
      <div>mocked-trade-image-cell</div>
    ),
}));
vi.mock("@/components/ImagePreviewModal", () => ({
  default: ({
    url,
    position,
    onNext,
    onPrev,
  }: {
    url: string;
    position?: { index: number; total: number };
    onNext?: () => void;
    onPrev?: () => void;
  }) => (
    <div data-testid="preview">
      <span data-testid="preview-url">{url}</span>
      <span data-testid="preview-pos">{position ? `${position.index}/${position.total}` : "нет"}</span>
      <button onClick={onPrev}>prev</button>
      <button onClick={onNext}>next</button>
    </div>
  ),
}));

function makeTrade(overrides: Partial<SerializedTrade> = {}): SerializedTrade {
  return {
    id: "t1",
    symbol: "BTCUSDT",
    base: "BTC",
    quote: "USDT",
    market: "spot",
    exchange: "binance",
    accountId: "acc1",
    side: "long",
    entryTime: "2026-07-01T10:00:00.000Z",
    exitTime: "2026-07-01T12:00:00.000Z",
    durationMs: 7200000,
    qty: 1,
    entryPrice: 100,
    exitPrice: 110,
    grossPnl: 10,
    fees: 1,
    netPnl: 9,
    returnPct: 9,
    fillCount: 2,
    result: "win",
    entryPoint: null,
    entryType: null,
    mistake: null,
    pattern: null,
    stopLoss: null,
    note: null,
    imageUrl: null,
    imageProvider: null,
    imagePublicUrl: null,
    ...overrides,
  } as SerializedTrade;
}

// Ответ /api/trades. Страница теперь не получает метрики и словари вместе со
// сделками — они приходят из /api/settings и /api/accounts.
function makeTradesResponse(trades: SerializedTrade[], total = trades.length) {
  return {
    trades,
    total,
    page: 0,
    pageSize: 25,
    symbols: [...new Set(trades.map((t) => t.symbol))],
  };
}

function jsonRes(body: unknown, ok = true) {
  return Promise.resolve({ ok, json: () => Promise.resolve(body) });
}

// Мини-«сервер»: отдаёт переданные строки на /api/trades и заглушки на
// сопутствующие эндпоинты. Фильтрация/сортировка теперь на бэкенде, поэтому
// тесты проверяют, что страница ПРОСИТ правильное, а не то, как она режет
// массив у себя.
function installFetch(rowsFor: (params: URLSearchParams) => SerializedTrade[]) {
  const fn = vi.fn((url: string) => {
    const u = String(url);
    if (u.startsWith("/api/trades")) {
      const params = new URLSearchParams(u.split("?")[1] ?? "");
      return jsonRes(makeTradesResponse(rowsFor(params)));
    }
    if (u === "/api/settings") {
      return jsonRes({
        entryPointOptions: [], entryTypeOptions: [], mistakeOptions: [], patternOptions: [],
      });
    }
    if (u === "/api/accounts") {
      return jsonRes([{ id: "acc1", label: "My Account", exchange: "binance", balance: 1000 }]);
    }
    if (u === "/api/risk/settings") return jsonRes({ profiles: {} });
    return jsonRes({ connected: false });
  });
  global.fetch = fn as unknown as typeof fetch;
  return fn;
}

// Параметры последнего запроса к /api/trades.
function lastTradesParams(fn: ReturnType<typeof installFetch>): URLSearchParams {
  const calls = fn.mock.calls.map((c) => String(c[0])).filter((u) => u.startsWith("/api/trades"));
  return new URLSearchParams(calls[calls.length - 1].split("?")[1] ?? "");
}

beforeEach(() => {
  vi.clearAllMocks();
  syncState = { anySyncing: false, completedAt: 0 };
  if (!URL.createObjectURL) {
    URL.createObjectURL = vi.fn(() => "blob:mock");
  } else {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:mock");
  }
  installFetch(() => []);
});

describe("TradesPage", () => {
  it("после синхронизации смена фильтра вызывает ровно одну загрузку сделок", async () => {
    syncState.completedAt = 1;
    const fn = installFetch(() => [makeTrade()]);
    const count = () => fn.mock.calls.filter(([url]) => url.startsWith("/api/trades?")).length;
    const { rerender } = render(<TradesPage />);
    await screen.findByText("BTCUSDT");
    expect(count()).toBe(1);
    await pickOption("trades.allSides", "dash.long");
    await waitFor(() => expect(lastTradesParams(fn).get("side")).toBe("long"));
    expect(count()).toBe(2);
    syncState.completedAt = 2;
    rerender(<TradesPage />);
    await screen.findByText("BTCUSDT");
    expect(count()).toBe(3);
  });

  it("shows loading state initially", () => {
    render(<TradesPage />);
    expect(screen.getByText("common.loading")).toBeInTheDocument();
  });

  it("shows empty state when there are no trades", async () => {
    render(<TradesPage />);
    expect(await screen.findByText("trades.empty")).toBeInTheDocument();
  });

  it("renders trades once loaded", async () => {
    installFetch(() => [makeTrade()]);
    render(<TradesPage />);
    expect(await screen.findByText("BTCUSDT")).toBeInTheDocument();
  });

  // Колонка «Рынок» показывает то, как пользователь назвал счёт при
  // подключении, а не тип рынка сделки (spot/perp/forex) — тип рынка сам по
  // себе не говорит, у какого брокера/биржи была сделка.
  it("shows the user's account label in the market column, not the raw market type", async () => {
    installFetch(() => [makeTrade({ accountId: "acc1", market: "spot" })]);
    render(<TradesPage />);
    // "My Account" встречается дважды: в фильтре счетов и в ячейке таблицы —
    // ищем именно ячейку (td), а не полагаемся на единственность в документе.
    const cell = await screen.findByTitle("My Account");
    expect(cell.tagName).toBe("TD");
    expect(screen.queryByText("spot")).not.toBeInTheDocument();
    expect(screen.queryByText("SPOT")).not.toBeInTheDocument();
  });

  it("asks the server for the ticker list only on the first load", async () => {
    const fn = installFetch(() => [makeTrade()]);
    render(<TradesPage />);
    await screen.findByText("BTCUSDT");

    const first = new URLSearchParams(
      String(fn.mock.calls.map((c) => String(c[0])).find((u) => u.startsWith("/api/trades"))!.split("?")[1]),
    );
    expect(first.get("withMeta")).toBe("1");

    // Смена фильтра → новый запрос, но словарь тикеров уже есть.
    await pickOption("trades.allSides", "dash.long");
    await waitFor(() => expect(lastTradesParams(fn).get("side")).toBe("long"));
    expect(lastTradesParams(fn).get("withMeta")).toBeNull();
  });

  it("expands a trade row on click to show detail fields", async () => {
    installFetch(() => [makeTrade()]);
    render(<TradesPage />);
    const row = (await screen.findByText("BTCUSDT")).closest("tr");
    expect(row).toBeTruthy();
    fireEvent.click(row!);
    expect(await screen.findByText("mocked-trade-image-cell")).toBeInTheDocument();
  });

  it("passes the side filter to the server and renders what it returns", async () => {
    const longTrade = makeTrade({ id: "t-long", symbol: "LONGCOIN", side: "long" });
    const shortTrade = makeTrade({ id: "t-short", symbol: "SHORTCOIN", side: "short" });
    const fn = installFetch((params) => {
      const side = params.get("side");
      return side === "all" || !side
        ? [longTrade, shortTrade]
        : [longTrade, shortTrade].filter((t) => t.side === side);
    });

    render(<TradesPage />);
    await screen.findByText("LONGCOIN");
    expect(screen.getByText("SHORTCOIN")).toBeInTheDocument();

    await pickOption("trades.allSides", "dash.long");

    await waitFor(() => expect(screen.queryByText("SHORTCOIN")).not.toBeInTheDocument());
    expect(screen.getByText("LONGCOIN")).toBeInTheDocument();
    expect(lastTradesParams(fn).get("side")).toBe("long");
  });

  it("passes sort key and direction to the server", async () => {
    const fn = installFetch(() => [makeTrade({ id: "t1", symbol: "AAA", netPnl: 5 })]);
    render(<TradesPage />);
    await screen.findByText("AAA");

    fireEvent.click(screen.getByText("trades.col.netPnl"));
    await waitFor(() => expect(lastTradesParams(fn).get("sort")).toBe("netPnl"));
    expect(lastTradesParams(fn).get("dir")).toBe("desc");

    fireEvent.click(screen.getByText("trades.col.netPnl"));
    await waitFor(() => expect(lastTradesParams(fn).get("dir")).toBe("asc"));
  });

  it("resets to the first page when a filter changes", async () => {
    const fn = installFetch(() => [makeTrade()]);
    render(<TradesPage />);
    await screen.findByText("BTCUSDT");
    await pickOption("trades.allSides", "dash.short");
    await waitFor(() => expect(lastTradesParams(fn).get("side")).toBe("short"));
    expect(lastTradesParams(fn).get("page")).toBe("0");
  });

  it("triggers syncAll when clicking the sync button", async () => {
    render(<TradesPage />);
    await screen.findByText("trades.empty");
    fireEvent.click(screen.getByText("trades.syncAll"));
    expect(mockSyncAll).toHaveBeenCalled();
  });

  it("requests the full filtered set (all=1) when exporting to CSV", async () => {
    const fn = installFetch(() => [makeTrade()]);
    render(<TradesPage />);
    await screen.findByText("BTCUSDT");

    // jsdom cannot navigate to blob URLs. Inspect the file prepared by
    // the real export function before the browser would take over.
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    try {
      fireEvent.click(screen.getByText("trades.csv"));
      await waitFor(() => expect(click).toHaveBeenCalledOnce());
      const exportCall = fn.mock.calls
        .map((c) => String(c[0]))
        .find((u) => u.startsWith("/api/trades") && u.includes("all=1"));
      expect(exportCall).toBeTruthy();
      const file = vi.mocked(URL.createObjectURL).mock.calls[0][0] as Blob;
      expect(await file.text()).toContain("BTCUSDT;dash.long;dash.spot;");
    } finally {
      click.mockRestore();
    }
  });

  // Скриншоты листаются прямо в просмотрщике — в пределах открытой страницы
  // таблицы (следующая порция сделок ещё не загружена).
  it("листает скриншоты сделок, не закрывая просмотр", async () => {
    installFetch(() => [
      makeTrade({ id: "t1", symbol: "AAA", imageUrl: "https://img/1" }),
      makeTrade({ id: "t2", symbol: "BBB", imageUrl: null }),
      makeTrade({ id: "t3", symbol: "CCC", imageUrl: "https://img/3" }),
    ]);
    render(<TradesPage />);
    await screen.findByText("AAA");

    // Ячейка со скриншотом живёт в подробностях сделки; раскрыта всегда одна
    // строка — на листание это не влияет, галерея собирается по всей странице.
    fireEvent.click(screen.getByText("AAA"));
    expect(screen.queryByTestId("preview")).not.toBeInTheDocument();

    fireEvent.click(screen.getByText(/смотреть https:\/\/img\/1/));
    expect(screen.getByTestId("preview-url")).toHaveTextContent("https://img/1");
    // Сделка без картинки в счёт не идёт.
    expect(screen.getByTestId("preview-pos")).toHaveTextContent("1/2");

    fireEvent.click(screen.getByText("next"));
    expect(screen.getByTestId("preview-url")).toHaveTextContent("https://img/3");
    // По кругу: с последнего снова на первый.
    fireEvent.click(screen.getByText("next"));
    expect(screen.getByTestId("preview-url")).toHaveTextContent("https://img/1");
  });

  it("не показывает стрелки, когда скриншот всего один", async () => {
    installFetch(() => [
      makeTrade({ id: "t1", symbol: "AAA", imageUrl: "https://img/1" }),
      makeTrade({ id: "t2", symbol: "BBB", imageUrl: null }),
    ]);
    render(<TradesPage />);
    await screen.findByText("AAA");

    fireEvent.click(screen.getByText("AAA"));
    fireEvent.click(screen.getByText(/смотреть/));

    expect(screen.getByTestId("preview-pos")).toHaveTextContent("1/1");
  });
});

// Объединение сетки лимиток в одну сделку (см. lib/trades/grouping.ts).
describe("TradesPage — объединённая сетка", () => {
  // Сервер отдаёт кластер как «строка-группа, затем её позиции по времени».
  const grid = () => [
    makeTrade({
      id: "acc1:group:g1", symbol: "GBPJPY", market: "forex", lots: 0.05,
      isGroup: true, groupKey: "grp1", memberCount: 3,
      entryPrice: 209.3246, netPnl: -19.02, fees: 0.2, rr: -1,
      stopSpread: 0, stopMin: 208.751, stopMax: 208.751,
    }),
    makeTrade({ id: "acc1:m1", symbol: "GBPJPY", market: "forex", lots: 0.01, groupKey: "grp1", entryPrice: 209.383, netPnl: -3.39 }),
    makeTrade({ id: "acc1:m2", symbol: "GBPJPY", market: "forex", lots: 0.01, groupKey: "grp1", entryPrice: 209.353, netPnl: -3.94 }),
  ];

  it("сетка занимает в списке одну строку с итогом", async () => {
    installFetch(() => grid());
    render(<TradesPage />);
    await screen.findAllByText("GBPJPY");

    expect(document.querySelectorAll("tbody tr[data-trade-id]")).toHaveLength(1);
    // В строке — суммарный P&L, а не P&L отдельной позиции.
    expect(screen.getAllByText(/19[.,]02/)).toHaveLength(1);
    expect(screen.queryByText(/3[.,]39/)).toBeNull();
    expect(screen.getByText(/×3/)).toBeInTheDocument();
  });

  it("свёрнутые позиции показываются под описанием при разворачивании", async () => {
    installFetch(() => grid());
    render(<TradesPage />);
    const cells = await screen.findAllByText("GBPJPY");

    // До разворачивания позиций на экране нет.
    expect(screen.queryByText(/3[.,]39/)).toBeNull();
    fireEvent.click(cells[0]);
    // После — видны обе позиции со своими ценами и P&L.
    expect(screen.getByText(/3[.,]39/)).toBeInTheDocument();
    expect(screen.getByText(/3[.,]94/)).toBeInTheDocument();
    expect(screen.getByText("trades.group.ungroup")).toBeInTheDocument();
  });

  it("уже объединённая сетка повторно не выбирается", async () => {
    installFetch(() => grid());
    render(<TradesPage />);
    await screen.findAllByText("GBPJPY");
    expect(document.querySelectorAll('input[type="checkbox"]')).toHaveLength(0);
  });

  it("выбор двух позиций открывает панель объединения", async () => {
    installFetch(() => [
      makeTrade({ id: "acc1:a", symbol: "GBPJPY", market: "forex", lots: 0.01 }),
      makeTrade({ id: "acc1:b", symbol: "GBPJPY", market: "forex", lots: 0.01 }),
    ]);
    render(<TradesPage />);
    await screen.findAllByText("GBPJPY");

    const boxes = document.querySelectorAll('input[type="checkbox"]');
    expect(boxes).toHaveLength(2);
    fireEvent.click(boxes[0]);
    fireEvent.click(boxes[1]);
    expect(screen.getByText(/trades.group.selected/)).toBeInTheDocument();
    expect(screen.getByText("trades.group.merge").closest("button")).not.toBeDisabled();
  });

  it("не предлагает объединить синхронные шорты USDCAD у разных брокеров", async () => {
    const first = makeTrade({
      id: "acc1:a", symbol: "USDCAD", side: "short", market: "forex", exchange: "mt5",
      lots: 0.07, entryTime: "2026-12-14T12:27:00Z", exitTime: "2026-12-14T17:53:00Z",
      entryPrice: 1.43851, exitPrice: 1.44154,
    });
    const fetch = installFetch(() => [
      first,
      { ...first, id: "acc2:b", accountId: "acc2", entryPrice: 1.43844, exitPrice: 1.44156 },
    ]);
    render(<TradesPage />);
    await screen.findAllByText("USDCAD");
    expect(screen.queryAllByTitle("trades.group.candidate")).toHaveLength(0);
    for (const box of screen.getAllByRole("checkbox")) fireEvent.click(box);
    const merge = screen.getByRole("button", { name: "trades.group.merge" });
    expect(merge).toBeDisabled();
    expect(merge).toHaveAttribute("title", "trades.group.mixedAccounts");
    expect(screen.getByText("trades.group.mixedAccounts")).toBeVisible();
    fireEvent.click(merge);
    expect(screen.queryByText("trades.group.title")).toBeNull();
    expect(fetch.mock.calls.some(([url]) => url === "/api/trades/groups")).toBe(false);
  });

  it("подсказка выбирает только позиции своего счёта", async () => {
    const first = makeTrade({ id: "acc1:a", symbol: "USDCAD", market: "forex", lots: 0.07 });
    const fetch = installFetch(() => [
      first, { ...first, id: "acc2:b", accountId: "acc2" }, { ...first, id: "acc1:c" },
    ]);
    render(<TradesPage />);
    await screen.findAllByText("USDCAD");
    const hints = screen.getAllByTitle("trades.group.candidate");
    expect(hints).toHaveLength(2);
    fireEvent.click(hints[0]);
    const boxes = screen.getAllByRole("checkbox");
    expect(boxes[0]).toBeChecked();
    expect(boxes[1]).not.toBeChecked();
    expect(boxes[2]).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "trades.group.merge" }));
    fireEvent.click(screen.getByText("trades.group.confirm"));
    await waitFor(() => expect(screen.queryByText("trades.group.title")).toBeNull());
    expect(fetch).toHaveBeenCalledWith("/api/trades/groups", expect.objectContaining({
      method: "POST", body: JSON.stringify({ tradeIds: ["acc1:a", "acc1:c"] }),
    }));
  });

  it("снимает выделение со скрытого фильтром счёта", async () => {
    const first = makeTrade({ id: "acc1:a", symbol: "USDCAD", market: "forex", lots: 0.07 });
    installFetch((params) => params.get("accountId") === "acc1"
      ? [first]
      : [first, { ...first, id: "acc2:b", accountId: "acc2" }]);
    render(<TradesPage />);
    await screen.findAllByText("USDCAD");
    fireEvent.click(screen.getAllByRole("checkbox")[1]);
    await pickOption("trades.allAccounts", "My Account");
    await waitFor(() => expect(screen.getAllByRole("checkbox")).toHaveLength(1));
    expect(screen.queryByText(/trades.group.selected/)).toBeNull();
  });

  it("лонг с шортом объединить нельзя", async () => {
    installFetch(() => [
      makeTrade({ id: "acc1:a", symbol: "GBPJPY", market: "forex", lots: 0.01, side: "long" }),
      makeTrade({ id: "acc1:b", symbol: "GBPJPY", market: "forex", lots: 0.01, side: "short" }),
    ]);
    render(<TradesPage />);
    await screen.findAllByText("GBPJPY");

    const boxes = document.querySelectorAll('input[type="checkbox"]');
    fireEvent.click(boxes[0]);
    fireEvent.click(boxes[1]);
    expect(screen.getByText("trades.group.merge").closest("button")).toBeDisabled();
  });
});

it("serializes edits to one trade and retries the latest snapshot on failure", async () => {
  const base = installFetch(() => [makeTrade()]);
  const writes: Record<string, unknown>[] = [];
  let release!: () => void;
  global.fetch = async (input, init) => {
    if (input !== "/api/annotations") return (await base(String(input))) as Response;
    writes.push(JSON.parse(String(init?.body)));
    if (writes.length === 1) await new Promise<void>((done) => { release = done; });
    return new Response("{}", { status: writes.length === 2 ? 503 : 200 });
  };
  const {container} = render(<TradesPage />);
  fireEvent.click((await screen.findByText("BTCUSDT")).closest("tr")!);
  const fields = container.querySelectorAll('input[inputmode="decimal"]');
  expect(fields).toHaveLength(3);
  const note = screen.getByPlaceholderText("trades.commentPlaceholder");
  for (const [field, value] of [[fields[0], "95,5"], [fields[1], "1"], [fields[2], "10"], [note, "  test note "]] as const) {
    fireEvent.focus(field);
    fireEvent.change(field, {target:{value}});
    fireEvent.blur(field);
  }
  expect(writes).toHaveLength(1);
  release();
  expect(await screen.findByRole("alert")).toHaveTextContent("settings.saveError");
  expect(writes[1]).toMatchObject({tradeKey:"t1",stopLoss:95.5,riskPct:1,riskAmount:10,note:"test note"});
  fireEvent.click(screen.getByText("common.save"));
  await waitFor(()=>expect(screen.queryByRole("alert")).toBeNull());
  expect(writes[2]).toEqual(writes[1]);
});

it("recovers from a failed list and sends account, market and annotation filters", async () => {
  const fn=installFetch(()=>[makeTrade()]);
  const real=global.fetch;
  let failed=false;
  global.fetch=async (input,init)=>{
    if(!failed && String(input).startsWith("/api/trades?")){
      failed=true;
      throw Error("offline");
    }
    return real(input,init);
  };
  render(<TradesPage/>);
  fireEvent.click(await screen.findByText(/common.error/));
  await screen.findByText("BTCUSDT");
  await pickOption("trades.allAccounts","My Account");
  await pickOption("dash.allMarketsEverything","dash.spot");
  await pickOption("trades.allResults","trades.win");
  for(const label of ["dash.allEntryPoints","dash.allEntryTypes","dash.allPatterns","dash.allMistakes"]){
    await pickOption(label,"common.unset");
  }
  const params=lastTradesParams(fn);
  expect(Object.fromEntries(params)).toMatchObject({accountId:"acc1",market:"spot",result:"win"});
  for(const field of ["entryPoint","entryType","pattern","mistake"])expect(params.get(field)).not.toBe("all");
},12000);

it("opens a hover chart and closes it when leaving the popup",async()=>{
  installFetch(()=>[makeTrade()]);
  render(<TradesPage/>);
  const symbol=await screen.findByText("BTCUSDT");
  fireEvent.mouseEnter(symbol);
  const popup=await screen.findByText("mocked-trade-chart");
  fireEvent.mouseLeave(symbol);
  fireEvent.mouseEnter(popup);
  fireEvent.mouseLeave(popup);
  expect(screen.queryByText("mocked-trade-chart")).toBeNull();
});
