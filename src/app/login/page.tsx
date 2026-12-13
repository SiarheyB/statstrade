import AuthForm from "@/components/AuthForm";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const platform = (await searchParams)?.next === "/platform";
  return <AuthForm platform={platform} mode="login" />;
}
