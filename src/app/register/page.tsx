import AuthForm from "@/components/AuthForm";

export default async function RegisterPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const platform = (await searchParams)?.next === "/platform";
  return <AuthForm platform={platform} mode="register" />;
}
