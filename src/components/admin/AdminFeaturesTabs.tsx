"use client";

// /admin/features валил в одну кучу шесть разных индикаторов/фич — разбито
// по вкладкам, как и в /admin/collector. Кнопки в шапке переключают,
// что показано, а не «листай, пока не найдёшь».
//
// Каждый индикатор — своя кнопка, а не одна общая «Индикаторы» на все
// сразу: иначе внутри неё снова была бы та же куча, от которой уходили.
// Playbooks и Mentor Mode — не индикаторы, а целые разделы кабинета
// (страница «Playbooks», ссылки на статистику) — общая кнопка для них
// уместна, у обоих просто «включено/выключено» и один-два параметра.
//
// forex/tradeRecommendations/econcal/news/orderflow/liqmap сюда не
// попадают вовсе — у них СВОИ страницы в админке, а не вкладка здесь.
import { useState } from "react";
import { BarChart3, Waves, Gauge, LineChart, Dices, NotebookPen, ChartCandlestick, Activity } from "lucide-react";
import FeatureConfigGroup from "@/components/admin/FeatureConfigGroup";

const TABS = [
  { id: "volumeProfile", label: "Профиль объёма", Icon: BarChart3, keys: ["volumeProfile"] },
  { id: "divergenceScanner", label: "Сканер дивергенций", Icon: Waves, keys: ["divergenceScanner"] },
  { id: "imbalanceIndicator", label: "Дисбаланс заявок", Icon: Gauge, keys: ["imbalanceIndicator"] },
  { id: "orderflowDepth", label: "Z-score и глубина", Icon: ChartCandlestick, keys: ["orderflowDepth"] },
  { id: "orderflowTape", label: "Лента сделок", Icon: Activity, keys: ["orderflowTape"] },
  { id: "exitEfficiency", label: "Эффективность выхода", Icon: LineChart, keys: ["exitEfficiency"] },
  { id: "monteCarlo", label: "Метод Монте-Карло", Icon: Dices, keys: ["monteCarlo"] },
  { id: "sections", label: "Разделы кабинета", Icon: NotebookPen, keys: ["playbooks", "mentorMode"] },
] as const;

type Tab = (typeof TABS)[number]["id"];

const english: Partial<Record<Tab, string>> = {
  volumeProfile: "Volume Profile",
  divergenceScanner: "Divergence Scanner",
  imbalanceIndicator: "Bid/Ask Imbalance",
  exitEfficiency: "Exit Efficiency",
  monteCarlo: "Monte Carlo",
  orderflowDepth: "Z-score and depth", orderflowTape: "Trade tape", sections: "Dashboard sections",
};

export default function AdminFeaturesTabs({ locale = "ru" }: { locale?: "en" | "ru" }) {
  const [tab, setTab] = useState<Tab>("volumeProfile");
  const active = TABS.find((t) => t.id === tab)!;

  return (
    <div className="mt-6 space-y-6">
      <div className="flex flex-wrap items-center gap-1 card p-1 w-fit">
        {TABS.map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition ${
              tab === id ? "bg-accent text-white" : "text-muted hover:text-fg"
            }`}
          >
            <Icon size={14} />
            {locale === "en" ? english[id] ?? label : label}
          </button>
        ))}
      </div>

      <FeatureConfigGroup locale={locale} key={active.id} keys={active.keys} />
    </div>
  );
}
