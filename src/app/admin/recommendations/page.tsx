import { getLocale } from "@/lib/i18n/server";
import AdminRecommendations from "@/components/AdminRecommendations";

export const dynamic = "force-dynamic";

export default async function AdminRecommendationsPage() {
  const en = (await getLocale()) === "en";
  return (
    <div className="p-6 md:p-8 max-w-6xl">
      <h1 className="text-2xl font-semibold tracking-tight">{en ? "Recommendations" : "Рекомендации"}</h1>
      <p className="mt-1 text-sm text-muted">
        {en ? "Daily levels, breakouts and false breakouts for Binance USDT perpetuals across crypto, gold, silver and stocks. Check the latest scan, recalculate manually and manage user access." : <>Дневные уровни + сетапы «пробой» / «ложный пробой» по всем бессрочным USDT-контрактам Binance
        (крипта, золото, серебро, акции). Статус последнего пересчёта, ручной пересчёт и настройки
        раздела для пользователей.</>}
      </p>
      <AdminRecommendations />
    </div>
  );
}
