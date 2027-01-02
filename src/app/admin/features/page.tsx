import { getServerT } from "@/lib/i18n/server";
import AdminFeaturesTabs from "@/components/admin/AdminFeaturesTabs";

export const dynamic = "force-dynamic";

export default async function AdminFeaturesPage() {
  const { t, locale } = await getServerT();
  return (
    <div className="p-6 md:p-8 max-w-6xl">
      <h1 className="text-2xl font-semibold tracking-tight">{t("admin.nav.features")}</h1>
      <p className="mt-1 text-sm text-muted">{t("admin.features.subtitle")}</p>
      <AdminFeaturesTabs locale={locale} />
    </div>
  );
}
