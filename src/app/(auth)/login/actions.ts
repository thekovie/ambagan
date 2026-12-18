"use server";

import { headers } from "next/headers";
import { z } from "zod";
import { getEnv } from "@/env";
import { normalizeEmail } from "@/server/auth/access";
import { clientIp } from "@/server/auth/client-ip";
import { signIn } from "@/server/auth/config";
import { loginIpLimiter, verifyIpLimiter } from "@/server/auth/limits";
import { decideLoginAttempt } from "@/server/auth/login-attempt";
import { mintHandoffToken, secondsUntilResend, verifyLoginCode as checkLoginCode } from "@/server/auth/login-code";
import { safeNext } from "@/server/auth/safe-next";
import { getDb } from "@/server/db/client";

export interface LoginState {
  error?: string;
  /** Present once a code is on its way: the page switches to the code step. */
  step?: "code";
  email?: string;
  next?: string;
  /** Seconds until another code can be requested (the same for every address, known or not). */
  resendIn?: number;
}

export interface VerifyState {
  error?: string;
  /** Where the browser goes next to finish signing in (Auth.js sets the session cookie there). */
  url?: string;
}

const schema = z.object({ email: z.email({ error: "Enter a valid email address." }).max(254) });
const TOO_MANY_MESSAGE = "Too many tries. Wait a few minutes, or use the link in the email.";
const BAD_CODE_MESSAGE = "That code didn't work or has expired. Check it, or send a new one.";

export async function requestLoginCode(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const parsed = schema.safeParse({ email: formData.get("email") });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Enter a valid email address." };

  const email = normalizeEmail(parsed.data.email);
  const next = safeNext(formData.get("next")) ?? undefined;
  if (decideLoginAttempt(clientIp(await headers()), loginIpLimiter) === "TOO_MANY") return { error: TOO_MANY_MESSAGE };

  // Unknown or deactivated addresses go through the same steps (no mail is sent) so the form can't be used to find members.
  // "/" sends each person to their own home (admins to /admin/dashboard, members to /dashboard): see src/app/page.tsx.
  await signIn("nodemailer", { email, redirectTo: next ?? "/", redirect: false });
  return { step: "code", email, next, resendIn: secondsUntilResend(getDb(), email, new Date()) };
}

export async function verifyLoginCode(_prev: VerifyState, formData: FormData): Promise<VerifyState> {
  const parsed = schema.safeParse({ email: formData.get("email") });
  const code = String(formData.get("code") ?? "").replace(/\D/g, "");
  if (!parsed.success || !/^\d{6}$/.test(code)) return { error: BAD_CODE_MESSAGE };

  if (!verifyIpLimiter.hit(clientIp(await headers())).allowed) return { error: TOO_MANY_MESSAGE };

  const { AUTH_SECRET } = getEnv();
  const email = normalizeEmail(parsed.data.email);
  const db = getDb();
  if (!checkLoginCode(db, email, code, new Date(), AUTH_SECRET)) return { error: BAD_CODE_MESSAGE };

  // Never redirect() to the callback from here: Next would fetch it server-side and the session cookie would be lost.
  // The browser opens it itself (see CodeStep). callbackUrl is always passed so a stale cookie can't decide where we land.
  const token = mintHandoffToken(db, email, new Date(), AUTH_SECRET);
  const query = new URLSearchParams({ token, email, callbackUrl: safeNext(formData.get("next")) ?? "/" });
  return { url: `/api/auth/callback/nodemailer?${query}` };
}
