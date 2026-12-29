import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getAuthUser, unauthorized, badRequest, serverError, readJsonBody } from "@/lib/api";
import { readBatchIds } from "@/lib/notificationReads";

// Личные уведомления пользователя для колокольчика в меню: подход цены к
// уровню, скорый выход новости. Объявления администратора приходят отдельно
// (/api/announcements) — они общие для всех, а эти адресные; колокольчик
// показывает и те, и другие одним списком.

// Сколько отдаём за раз. Колокольчик — не архив: показывает свежее, остальное
// всё равно чистится по сроку хранения (см. lib/notifications.ts).
const LIMIT = 30;

export async function GET() {
  const user = await getAuthUser();
  if (!user) return unauthorized();
  try {
    const notifications = await prisma.userNotification.findMany({
      where: { userId: user.userId },
      orderBy: { createdAt: "desc" },
      take: LIMIT,
    });
    return NextResponse.json({ notifications });
  } catch (err) {
    return serverError((err as Error).message);
  }
}

/**
 * Отметить прочитанным одно уведомление, группу из колокольчика или все.
 */
export async function POST(req: Request) {
  const user = await getAuthUser();
  if (!user) return unauthorized();
  const body = (await readJsonBody(req)) as { id?: unknown; ids?: unknown; all?: unknown } | null;
  const ids = readBatchIds(body?.ids);
  if (body?.ids !== undefined && !ids) return badRequest("Некорректный список уведомлений");
  try {
    // userId в условии обязателен и в ветке по id — иначе чужой id помечал бы
    // чужое уведомление.
    const where = ids
      ? { userId: user.userId, id: { in: ids }, readAt: null }
      : body?.all === true
        ? { userId: user.userId, readAt: null }
        : typeof body?.id === "string"
          ? { userId: user.userId, id: body.id }
          : null;
    if (!where) return NextResponse.json({ ok: true, updated: 0 });
    const { count } = await prisma.userNotification.updateMany({
      where,
      data: { readAt: new Date() },
    });
    return NextResponse.json({ ok: true, updated: count });
  } catch (err) {
    return serverError((err as Error).message);
  }
}
