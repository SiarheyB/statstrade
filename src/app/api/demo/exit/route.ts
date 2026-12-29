import { clearSessionCookie } from "@/lib/auth";
import { redirectLocal } from "@/lib/api";

// Для редиректа записываем обе cookie прямо в возвращаемый ответ.
export async function POST() {
  const res = redirectLocal("/");
  res.headers.set("Cache-Control", "private, no-store");
  await clearSessionCookie(res);
  return res;
}
