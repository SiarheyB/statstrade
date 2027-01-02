import { getServerT } from "@/lib/i18n/server";
import AdminExchanges from "@/components/AdminExchanges";

export const dynamic = "force-dynamic";

export default async function AdminExchangesPage() {
  const { locale } = await getServerT();
  const en = locale === "en";
  return (
    <div className="p-6 md:p-8 max-w-6xl">
      <h1 className="text-2xl font-semibold tracking-tight">{en ? "Exchanges" : "Биржи"}</h1>
      <p className="mt-1 text-sm text-muted">
        {en ? "Manage exchanges available for account sync. Disabled exchanges disappear from the new account form. Existing connections, the order map and the liquidation map are unaffected."
          : "Включение/отключение бирж для синхронизации аккаунтов. Отключённая биржа исчезает из формы добавления аккаунта. На уже подключённые аккаунты и карты ордеров/ликвидаций не влияет."}
      </p>
      <AdminExchanges />
    </div>
  );
}
