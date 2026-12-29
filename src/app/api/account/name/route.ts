import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getAuthUser, unauthorized, badRequest, serverError } from "@/lib/api";

export const dynamic = "force-dynamic";

const schema = z.object({ name: z.string().min(1).max(80) });

export async function PATCH(req: Request) {
  const user = await getAuthUser();
  if (!user) return unauthorized();
  try {
    const parsed = schema.safeParse(await req.json());
    if (!parsed.success) return badRequest("Проверьте данные");
    const name = parsed.data.name.trim().replace(/\s+/g, " ");
    if (!/^[\p{L}\p{N} _-]+$/u.test(name) || name.length < 3 || name.length > 20) return badRequest("Имя: от 3 до 20 символов — буквы, цифры, пробел, дефис");

    await prisma.user.update({ where: { id: user.userId }, data: { name } });

    return NextResponse.json({ ok: true, name });
  } catch (err) {
    return serverError((err as Error).message);
  }
}
