import { NextResponse } from "next/server";
import { clearSessionCookie } from "@/lib/auth";

export async function POST(request: Request) {
  // Обычная отправка формы выгружает кабинет вместе с клиентским кэшем Next.
  const res = request.headers.get("accept")?.includes("text/html")
    ? new NextResponse(null, { status: 303, headers: { Location: "/login" } })
    : NextResponse.json({ ok: true });
  res.headers.set("Cache-Control", "private, no-store");
  await clearSessionCookie(res);
  return res;
}
