import { isAdminEmail } from "@/lib/admin";
import { prisma } from "@/lib/db";

// Page and API bundles can hold different 15s feature caches. Read the two
// access flags in one query so an admin change applies on the next request.
export async function platformAvailable(email?: string): Promise<boolean> {
  const disabled = await prisma.featureConfig.findMany({
    where: {
      key: { in: ["platform", "platformPublicAccess"] },
      enabled: false,
    },
    select: { key: true },
  });
  return disabled.every(
    ({ key }) => key === "platformPublicAccess" && isAdminEmail(email),
  );
}
