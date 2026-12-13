import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import OrderTicket from "@/components/game/OrderTicket";
import { useGameStore } from "@/store/gameStore";
import type { Asset } from "@/engine/entities/types";

vi.mock("@/lib/i18n/provider", () => ({
  useI18n: () => ({ t: (k: string) => k, locale: "ru", timezone: "auto" }),
}));

const asset: Asset = {
  id: "STK_TEST",
  symbol: "TEST",
  name: "Test Co",
  assetClass: "stock",
  correlationGroup: "tech_stocks",
  startPrice: 100, baseVolatility: 0.32,
  baseDrift: 0.09,
  tickSize: 0.01,
  tradingHours: "session",
};

function resetStore(balance = 10_000) {
  useGameStore.setState((s) => ({
    ...s,
    game: {
      ...s.game,
      account: { ...s.game.account, balance, positions: [], pendingOrders: [] },
      prices: { [asset.id]: 100 },
      activeAssets: [asset],
    },
  }));
}

// Акция торгуется только в дневную сессию будней, а тесты запускаются в
// любой день недели. Без фиксации часов кнопки «купить/продать» были бы
// заблокированы через раз — поэтому прибиваем время к будничной сессии.
const TRADING_HOURS = new Date("2026-09-08T15:00:00Z").getTime();
const CLOSED_HOURS = new Date("2026-09-05T12:00:00Z").getTime(); // суббота

beforeEach(() => {
  vi.spyOn(Date, "now").mockReturnValue(TRADING_HOURS);
  resetStore();
});

afterEach(() => {
  vi.restoreAllMocks();
});

function renderTicket(overrides: Partial<Parameters<typeof OrderTicket>[0]> = {}) {
  return render(
    <OrderTicket
      assets={[asset]}
      selectedAssetId={asset.id}
      onSelectAsset={() => {}}
      prices={{ [asset.id]: 100 }}
      dayChange={{ [asset.id]: 0 }}
      balance={10_000}
      maxLeverage={1}
      {...overrides}
    />,
  );
}

describe("OrderTicket", () => {
  it("показывает текущую цену выбранного актива", () => {
    renderTicket();
    // Цена встречается дважды: в списке инструментов и в строке «текущая
    // цена». Проверяем именно строку тикета.
    const ticket = screen.getByTestId("order-ticket");
    expect(ticket.textContent).toMatch(/game\.order\.currentPrice/);
    expect(ticket.textContent).toMatch(/100/);
  });

  it("открывает long-позицию по кнопке Buy и обновляет баланс в сторе", () => {
    renderTicket();
    fireEvent.change(screen.getByTestId("order-ticket").querySelector('input[type="number"]')!, {
      target: { value: "10" },
    });
    fireEvent.click(screen.getByTestId("buy-button"));
    const s = useGameStore.getState();
    expect(s.game.account.positions).toHaveLength(1);
    expect(s.game.account.positions[0].side).toBe("long");
    expect(s.game.account.balance).toBe(10_000 - 10 * 100);
  });

  it("открывает short-позицию по кнопке Sell", () => {
    renderTicket();
    fireEvent.click(screen.getByTestId("sell-button"));
    const s = useGameStore.getState();
    expect(s.game.account.positions).toHaveLength(1);
    expect(s.game.account.positions[0].side).toBe("short");
  });

  it("блокирует кнопки Buy/Sell, когда стоимости не хватает на балансе (edge case раздела 26)", () => {
    resetStore(50); // хватит меньше чем на 1 акцию по 100 при размере по умолчанию (10)
    renderTicket({ balance: 50 });
    expect(screen.getByTestId("buy-button")).toBeDisabled();
    expect(screen.getByTestId("sell-button")).toBeDisabled();
    fireEvent.click(screen.getByTestId("buy-button"));
    expect(useGameStore.getState().game.account.positions).toHaveLength(0);
  });

  it("передаёт stopLoss/takeProfit в открытую позицию", () => {
    renderTicket();
    fireEvent.change(screen.getByTestId("order-stoploss-input"), { target: { value: "90" } });
    fireEvent.change(screen.getByTestId("order-takeprofit-input"), { target: { value: "120" } });
    fireEvent.click(screen.getByTestId("buy-button"));
    const p = useGameStore.getState().game.account.positions[0];
    expect(p.stopLoss).toBe(90);
    expect(p.takeProfit).toBe(120);
  });

  it("без плеча в стиле (maxLeverage=1) не показывает слайдер плеча", () => {
    renderTicket({ maxLeverage: 1 });
    expect(screen.queryByText("game.order.leverage")).not.toBeInTheDocument();
  });

  it("с плечом в стиле — открывает позицию с выбранным плечом, резервируя requiredMargin", () => {
    renderTicket({ maxLeverage: 10 });
    const slider = screen.getByRole("slider");
    fireEvent.change(slider, { target: { value: "5" } });
    fireEvent.click(screen.getByTestId("buy-button"));
    const p = useGameStore.getState().game.account.positions[0];
    expect(p.leverage).toBe(5);
    // requiredMargin = 100*10/5 = 200, а не 1000.
    expect(useGameStore.getState().game.account.balance).toBe(10_000 - 200);
  });

  it("показывает цены ликвидации long/short, когда плечо больше 1", () => {
    renderTicket({ maxLeverage: 10 });
    const slider = screen.getByRole("slider");
    fireEvent.change(slider, { target: { value: "5" } });
    expect(screen.getByText("game.order.liqLong")).toBeInTheDocument();
    expect(screen.getByText("game.order.liqShort")).toBeInTheDocument();
  });

  it("не показывает подсказку по размеру позиции, пока стоп-лосс не заполнен", () => {
    renderTicket();
    expect(screen.queryByText("game.order.suggestedSize")).not.toBeInTheDocument();
  });

  it("показывает рекомендуемый размер позиции после заполнения стоп-лосса", () => {
    renderTicket();
    fireEvent.change(screen.getByTestId("order-stoploss-input"), { target: { value: "95" } });
    expect(screen.getByText("game.order.suggestedSize")).toBeInTheDocument();
  });

  // Регрессия: стрелки нативного <input type="number"> на пустом поле
  // шагают от нуля — клик по стрелке вверх при шаге 0.01 давал «0.01»,
  // цифру без всякой связи с ценой инструмента. Свои стрелки должны на
  // пустом поле стартовать от РЫНОЧНОЙ цены, а не от нуля.
  it("стрелка на пустом поле стоп-лосса стартует от текущей цены, а не от нуля", () => {
    renderTicket(); // цена инструмента — 100, tickSize — 0.01
    const up = screen.getByTestId("order-stoploss-input").parentElement!.querySelector('button[aria-label="+"]')!;
    fireEvent.click(up);
    expect(screen.getByTestId("order-stoploss-input")).toHaveValue("100.01");
  });

  it("повторный клик по стрелке шагает от уже введённого значения на tickSize", () => {
    renderTicket();
    const input = screen.getByTestId("order-takeprofit-input");
    const down = input.parentElement!.querySelector('button[aria-label="-"]')!;
    fireEvent.change(input, { target: { value: "110" } });
    fireEvent.click(down);
    expect(input).toHaveValue("109.99");
  });
});

describe("OrderTicket на закрытом рынке", () => {
  it("по рынку войти нельзя, но заявку поставить можно", () => {
    vi.spyOn(Date, "now").mockReturnValue(CLOSED_HOURS);
    renderTicket();
    // Рыночный вход заблокирован вместе с самой кнопкой типа входа.
    expect(screen.getByTestId("buy-button")).toBeDisabled();

    fireEvent.click(screen.getByText("game.order.entry.limit"));
    fireEvent.change(screen.getByTestId("order-level-input"), { target: { value: "95" } }); // уровень лимитки
    fireEvent.change(screen.getByTestId("order-ticket").querySelector('input[type="number"]')!, { target: { value: "10" } }); // размер
    fireEvent.click(screen.getByTestId("buy-button"));

    const orders = useGameStore.getState().game.account.pendingOrders;
    expect(orders).toHaveLength(1);
    expect(orders[0].limitPrice).toBe(95);
    // Позиция при этом не открылась: рынок закрыт, заявка ждёт открытия.
    expect(useGameStore.getState().game.account.positions).toHaveLength(0);
  });
});

describe("OrderTicket — отложенные заявки", () => {
  it("лимитка выше рынка отклоняется как опечатка, а не ставится", () => {
    renderTicket();
    fireEvent.click(screen.getByText("game.order.entry.limit"));
    fireEvent.change(screen.getByTestId("order-level-input"), { target: { value: "105" } });
    fireEvent.change(screen.getByTestId("order-ticket").querySelector('input[type="number"]')!, { target: { value: "10" } });
    fireEvent.click(screen.getByTestId("buy-button"));
    expect(useGameStore.getState().game.account.pendingOrders).toHaveLength(0);
    expect(screen.getByText("game.order.errorLevelSide")).toBeInTheDocument();
  });

  it("стоп на пробой ставится и несёт с собой плечо и стиль", () => {
    renderTicket();
    fireEvent.click(screen.getByText("game.order.entry.stop"));
    fireEvent.change(screen.getByTestId("order-level-input"), { target: { value: "110" } });
    fireEvent.change(screen.getByTestId("order-ticket").querySelector('input[type="number"]')!, { target: { value: "5" } });
    fireEvent.click(screen.getByTestId("buy-button"));
    const orders = useGameStore.getState().game.account.pendingOrders;
    expect(orders).toHaveLength(1);
    expect(orders[0].type).toBe("stop");
    expect(orders[0].stopPrice).toBe(110);
    expect(orders[0].style).toBeTruthy();
  });
});
