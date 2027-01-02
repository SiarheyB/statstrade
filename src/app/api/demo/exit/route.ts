import { clearSessionCookie } from "@/lib/auth";
import { redirectLocal } from "@/lib/api";

// Для редиректа записываем обе cookie прямо в возвращаемый ответ.
export async function POST(req: Request) {
  const register = new URL(req.url).searchParams.get("register") === "1";
  const res = redirectLocal(register ? "/register" : "/");
  res.headers.set("Cache-Control", "private, no-store");
  await clearSessionCookie(res);
  return res;
}
