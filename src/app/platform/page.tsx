import { platformAvailable } from "@/lib/platformAccess";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { redirect } from "next/navigation";
import { preferences, initial } from "./market";
import AccountTerminal from "./AccountTerminal";
export const metadata = {
  title: "Терминал • TradeStats",
  description: "Графики Binance и Bybit, индикаторы, скринер и оповещения.",
  alternates: { canonical: "https://platform.tradingstat.ru/" },
};
export default async function Platform() {
  const session = await getSession();
  if (!session) redirect("/login?next=/platform");
  if (session.demo || !(await platformAvailable(session.email))) redirect("/dashboard");
  const saved = await prisma.platformSettings.findUnique({
    where: { userId: session.userId },
  });
  return (
    <AccountTerminal
      key={session.userId}
      owner={session.userId}
      revision={saved?.revision ?? 0}
      settings={saved ? preferences.parse(saved.state) : initial}
    />
  );
}
