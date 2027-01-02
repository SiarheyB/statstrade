import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

// Read-only rollout status. Never return account information or trade counts.
export async function GET() {
  const pending = await prisma.mfeHistory.findFirst({ where: { status: "pending" }, select: { status: true } });
  const skipped = !pending && await prisma.mfeHistory.findFirst({
    where: { status: { notIn: ["verified", "superseded"] } }, select: { status: true },
  });
  return Response.json({ history: pending ? "processing" : skipped ? "partial" : "complete" },
    { headers: { "Cache-Control": "no-store" } });
}
