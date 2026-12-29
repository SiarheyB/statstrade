import { NextResponse } from "next/server";
import { getFeatureConfig } from "@/lib/featureConfig";
import { forbidden } from "@/lib/api";

// Общая проверка доступа к разделу «Карта ордеров» — используется всеми
// /api/orderflow/* роутами. Поверх него действуют переключатели индикаторов.
// orderflow — общий выключатель, блокирует ВСЕХ, включая админа (тот же
// приём, что у forexAccess.ts).
//
// Возвращает NextResponse с ошибкой, если доступ запрещён, иначе null —
// вызывающий код делает `const denied = await orderflowAccessError(); if (denied) return denied;`
export async function orderflowAccessError(): Promise<NextResponse | null> {
  const cfg = await getFeatureConfig("orderflow");
  if (cfg && !cfg.enabled) {
    return forbidden("Раздел «Карта ордеров» временно отключён администратором.");
  }
  return null;
}

// Одна загрузка таблицы FeatureConfig на весь набор благодаря кэшу featureRows.
export async function orderflowIndicators() {
  const [profile, divergence, imbalance, depth, tape] = await Promise.all([
    getFeatureConfig("volumeProfile"),
    getFeatureConfig("divergenceScanner"),
    getFeatureConfig("imbalanceIndicator"),
    getFeatureConfig("orderflowDepth"),
    getFeatureConfig("orderflowTape"),
  ]);
  return {
    volumeProfile: profile.enabled,
    divergenceScanner: divergence.enabled,
    imbalanceIndicator: imbalance.enabled,
    orderflowDepth: depth.enabled,
    orderflowTape: tape.enabled,
  };
}
export type OrderflowIndicators = Awaited<ReturnType<typeof orderflowIndicators>>;
