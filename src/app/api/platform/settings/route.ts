import { platformAvailable } from "@/lib/platformAccess";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { preferences } from "@/app/platform/market";
import { z } from "zod";

export async function GET() {
  const s = await getSession();
  if (!s || s.demo) return new Response(null, { status: 401 });
  if (!(await platformAvailable(s.email)))
    return new Response(null, { status: 403 });
  return Response.json(
    { owner: s.userId },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
const body = z.object({
  owner: z.string(),
  revision: z.number().int().nonnegative(),
  state: preferences,
});
export async function PUT(req: Request) {
  const s = await getSession();
  if (!s || s.demo) return new Response(null, { status: 401 });
  if (!(await platformAvailable(s.email)))
    return new Response(null, { status: 403 });
  if (!req.headers.get("content-type")?.startsWith("application/json"))
    return new Response(null, { status: 415 });
  const raw = await req.text();
  if (raw.length > 3000000) return new Response(null, { status: 413 });
  let input: unknown;
  try {
    input = JSON.parse(raw);
  } catch {
    return new Response(null, { status: 400 });
  }
  const parsed = body.safeParse(input);
  if (!parsed.success) return new Response(null, { status: 400 });
  const { owner, revision, state } = parsed.data;
  if (owner !== s.userId) return new Response(null, { status: 403 });
  const userId = s.userId;
  const result =
    revision === 0
      ? await prisma.platformSettings.createMany({
          data: [{ userId, state }],
          skipDuplicates: true,
        })
      : await prisma.platformSettings.updateMany({
          where: { userId, revision },
          data: { state, revision: { increment: 1 } },
        });
  if (!result.count) return new Response(null, { status: 409 });
  return Response.json({ revision: revision + 1 });
}
