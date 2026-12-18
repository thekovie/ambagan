"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { clientIp } from "@/server/auth/client-ip";
import { signIn } from "@/server/auth/config";
import { acceptInvitation } from "@/server/auth/invitations";
import { inviteIpLimiter } from "@/server/auth/limits";
import { secondsUntilResend } from "@/server/auth/login-code";
import { getDb } from "@/server/db/client";
import type { LoginState } from "../../login/actions";

export async function acceptInvite(token: string): Promise<LoginState> {
  const ip = clientIp(await headers());
  if (inviteIpLimiter.isLimited(ip)) redirect(`/invite/${encodeURIComponent(token)}`);

  const result = acceptInvitation(getDb(), token);
  // Not valid (expired, reused, deactivated): the page renders the matching message. Only these count against the limit.
  if (result.status !== "valid") {
    inviteIpLimiter.hit(ip);
    redirect(`/invite/${encodeURIComponent(token)}`);
  }

  // "/" sends each person to their own home (see src/app/page.tsx).
  await signIn("nodemailer", { email: result.user.email, redirectTo: "/", redirect: false });
  return { step: "code", email: result.user.email, resendIn: secondsUntilResend(getDb(), result.user.email, new Date()) };
}
