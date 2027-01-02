import { redirect } from "next/navigation";
import { disabledFeatures } from "@/lib/featureConfig";
import { getSession } from "@/lib/auth";
import { isAdminSession } from "@/lib/admin";
import DashboardNav from "@/components/DashboardNav";
import SyncProvider from "@/components/SyncProvider";
import { SidebarProvider } from "@/lib/sidebar/provider";
import DemoBanner from "@/components/landing/DemoBanner";
import PresenceBeacon from "@/components/PresenceBeacon";
import EconCalAlerts from "@/components/EconCalAlerts";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getSession();
  if (!session) redirect("/login");

  const disabled = await disabledFeatures().catch(() => []);

  return (
    <SyncProvider readOnly={session.demo === true} autoSync={!session.demo}>
      {/* Статус «онлайн» в админке, см. components/PresenceBeacon.tsx */}
      {!session.demo && <PresenceBeacon />}
      {/* Напоминания перед выходом новостей — поверх любой страницы кабинета. */}
      <EconCalAlerts />
      <SidebarProvider>
        <div className="md:flex min-h-screen">
          <DashboardNav disabledFeatures={disabled} email={session.email} isAdmin={isAdminSession(session)} demo={session.demo === true} />
          <main className="flex-1 min-w-0 overflow-x-hidden">
            {session.demo && <DemoBanner />}
            {children}
          </main>
        </div>
      </SidebarProvider>
    </SyncProvider>
  );
}
