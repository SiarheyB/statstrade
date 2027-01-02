import { getServerT } from "@/lib/i18n/server";
import AdminAnnouncements from "@/components/AdminAnnouncements";

export const dynamic = "force-dynamic";

export default async function AdminAnnouncementsPage() {
  const { t } = await getServerT();
  return (
    <div className="p-6 md:p-8 max-w-4xl">
      <h1 className="text-2xl font-semibold tracking-tight">{t("admin.announcements.title")}</h1>
      <p className="mt-1 text-sm text-muted">{t("admin.announcements.subtitle")}</p>
      <AdminAnnouncements />
    </div>
  );
}