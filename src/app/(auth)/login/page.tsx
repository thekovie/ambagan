import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { safeNext } from "@/server/auth/safe-next";
import { getSessionUser } from "@/server/auth/session";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const next = safeNext((await searchParams).next) ?? undefined;
  const user = await getSessionUser();
  if (user) redirect(next ?? (user.role === "ADMIN" ? "/admin/dashboard" : "/dashboard"));

  return <LoginForm next={next} />;
}
