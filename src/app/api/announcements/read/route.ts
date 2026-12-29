import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getAuthUser, unauthorized, badRequest, serverError, readJsonBody } from "@/lib/api";
import { readBatchIds } from "@/lib/notificationReads";

export async function POST(req: Request) {
  const user = await getAuthUser();
  if (!user) return unauthorized();

  const body = (await readJsonBody(req)) as { announcementId?: unknown; ids?: unknown } | null;
  try {
    if (body?.ids !== undefined) {
      const ids = readBatchIds(body.ids);
      if (!ids) return badRequest("Некорректный список объявлений");
      await prisma.announcementRead.createMany({
        data: ids.map((announcementId) => ({ userId: user.userId, announcementId })),
        skipDuplicates: true,
      });
      return NextResponse.json({ success: true });
    }

    if (!body?.announcementId || typeof body.announcementId !== "string") {
      return badRequest("announcementId is required");
    }
    await prisma.announcementRead.upsert({
      where: {
        userId_announcementId: {
          userId: user.userId,
          announcementId: body.announcementId,
        },
      },
      create: {
        userId: user.userId,
        announcementId: body.announcementId,
      },
      update: {},
    });

    return NextResponse.json({ success: true });
  } catch (err) {
    return serverError((err as Error).message);
  }
}
