import { notFound } from "next/navigation";
import { getAdminSession } from "@/lib/admin";
import { prisma } from "@/lib/db";
import FeatureAccessToggle from "@/components/admin/FeatureAccessToggle";

export default async function AdminPlatformPage() {
  const session = await getAdminSession();
  if (!session || session.demo) notFound();
  const accounts = await prisma.platformSettings.count();
  return (
    <div className="p-6 md:p-8 max-w-3xl space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight">
        Торговая платформа
      </h1>
      <section className="card p-5">
        <h2 className="text-lg font-medium">Доступ к графикам</h2>
        <FeatureAccessToggle featureKey="platform" compact />
        <FeatureAccessToggle featureKey="platformPublicAccess" compact />
        <p className="mt-4 text-xs text-muted">
          Для входа всегда нужна учётная запись. Отключение доступа сохраняет
          настройки и рисунки. Изменения записываются в журнал аудита.
        </p>
      </section>
      <div className="flex flex-wrap justify-between gap-3 text-sm">
        <span>
          Аккаунтов с сохранёнными настройками — <b>{accounts}</b>
        </span>
        <a
          className="text-accent hover:underline"
          href="/platform"
          target="_blank"
          rel="noopener noreferrer"
        >
          Открыть платформу ↗
        </a>
      </div>
    </div>
  );
}
