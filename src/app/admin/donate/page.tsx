import { getServerT } from "@/lib/i18n/server";
import AdminDonate from "@/components/AdminDonate";

export const dynamic = "force-dynamic";

export default async function AdminDonatePage() {
  const { locale } = await getServerT();
  const en = locale === "en";
  return (
    <div className="p-6 md:p-8 max-w-2xl">
      <h1 className="text-2xl font-semibold tracking-tight">{en ? "Donation wallets" : "Кошельки для донатов"}</h1>
      <p className="mt-1 text-sm text-muted">
        {en ? "These addresses appear under Donate in the menu. Hide a wallet without deleting it or add another network."
          : "Адреса, которые пользователь видит в кнопке «Донат» в меню. Можно отключить кошелёк без удаления или добавить новую сеть."}
      </p>
      <AdminDonate />
    </div>
  );
}
