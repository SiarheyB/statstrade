import { NextResponse } from "next/server";
import { badRequest, forbidden, getAuthUser, serverError, unauthorized } from "@/lib/api";
import { orderflowAccessError, orderflowIndicators } from "@/lib/orderflowAccess";
import { closedDepthMinute, FLUSH_DELAY, MINUTE, SYMBOLS, compactUpdate, INTERVALS } from "@/lib/depth";
import { createDepthReader } from "@/lib/depthData";
import { createRouteCache } from "@/lib/routeCache";

const cache = createRouteCache(2 * MINUTE, SYMBOLS.length * INTERVALS.length * 2);
const load = createDepthReader();

export async function GET(req: Request) {
  const user = await getAuthUser();
  if (!user) return unauthorized();
  if (user.demo) return forbidden("Недоступно в деморежиме.");
  const denied = await orderflowAccessError();
  if (denied) return denied;
  const { orderflowDepth, orderflowTape, imbalanceIndicator } = await orderflowIndicators();
  if (!orderflowDepth) return forbidden("Индикатор глубины отключён администратором.");

  const params = new URL(req.url).searchParams;
  const symbol = SYMBOLS.find((s) => s === (params.get("symbol") ?? "BTCUSDT"));
  const interval = INTERVALS.find((i) => i === (params.get("interval") ?? "1h"));
  if (!symbol || !interval) return badRequest("Недопустимый инструмент или интервал");
  try {
    const minute = closedDepthMinute(Date.now());
    const frame = await cache.fetch(symbol + interval + minute, () => load(symbol, interval, minute));
    // Параметр описывает прошлый снимок клиента. Права определяет только сервер.
    const changed = params.has("tape") && params.get("tape") !== String(Number(orderflowTape));
    const update = changed ? frame : compactUpdate(frame, Number(params.get("since")));
    // Apply permissions after the shared cache, without modifying its contents.
    const panels = orderflowTape
      ? update.panels
      : update.panels.map((panel) => ({
          ...panel,
          bars: panel.bars.map((bar) => ({ ...bar, flow: null, tradeDelta: null })),
        }));
    return NextResponse.json(
      { ...update, panels, tapeEnabled: orderflowTape, imbalanceEnabled: imbalanceIndicator },
      {
        headers: {
          "Cache-Control": "private, no-store",
          "X-Refresh-In": String(Math.max(1000, minute + 2 * MINUTE + FLUSH_DELAY - Date.now())),
        },
      },
    );
  } catch (e) {
    return serverError(`[orderflow/depth] ${String(e)}`);
  }
}
