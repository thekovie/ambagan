import "server-only";
import { DrizzleAdapter } from "@auth/drizzle-adapter";
import NextAuth, { type NextAuthConfig } from "next-auth";
import Nodemailer from "next-auth/providers/nodemailer";
import { getEnv } from "@/env";
import { getDb } from "@/server/db/client";
import { accounts, sessions, users, verificationTokens } from "@/server/db/schema";
import { loginEmail } from "@/server/email/auth-templates";
import { recordDirectEmail } from "@/server/email/queue";
import { sendMail } from "@/server/email/transport";
import { checkSignIn, normalizeEmail } from "./access";
import { issueLoginCode } from "./login-code";
import { authRedirect } from "./safe-next";

const DAY_S = 24 * 60 * 60;
/** A sign-in link is a password for as long as it is valid: long enough to open the email, short enough not to sit in an inbox. */
const SIGN_IN_LINK_S = 30 * 60;

function buildConfig(): NextAuthConfig {
  const env = getEnv();
  const db = getDb();
  // Emailed links must point at our own origin, never at whatever Host header the request carried.
  process.env.AUTH_URL = env.APP_URL;

  return {
    adapter: DrizzleAdapter(db, {
      usersTable: users,
      accountsTable: accounts,
      sessionsTable: sessions,
      verificationTokensTable: verificationTokens,
    }),
    // We sit behind a reverse proxy. Safe because AUTH_URL (set above) pins the origin used in links.
    trustHost: true,
    // Explicit, so the code hand-off hashes with exactly the value Auth.js verifies against (it would otherwise use an array).
    secret: env.AUTH_SECRET,
    // Database sessions so deactivating a member (deleting their rows) logs them out immediately.
    session: { strategy: "database", maxAge: 30 * DAY_S, updateAge: DAY_S },
    pages: { signIn: "/login", verifyRequest: "/login", error: "/login/error" },
    providers: [
      Nodemailer({
        // Mail goes out through our own transport below; this value is never used for delivery.
        server: { jsonTransport: true },
        from: env.smtp?.fromEmail ?? "noreply@localhost",
        maxAge: SIGN_IN_LINK_S,
        async sendVerificationRequest({ identifier, url }) {
          // No account enumeration: every valid address gets a code row (and the same cooldown); only members get mail.
          const code = issueLoginCode(db, normalizeEmail(identifier), new Date(), env.AUTH_SECRET);
          if (!code || !checkSignIn(db, identifier, env.ADMIN_EMAIL).ok) return;
          // Not awaited: SMTP latency (or failure) must not reveal that the address exists.
          // Outcomes are logged for the admin; a failed sign-in link is simply requested again.
          const mail = loginEmail({ code, url });
          const log = (error?: string) => {
            try {
              recordDirectEmail(db, { type: "LOGIN", toEmail: identifier, subject: mail.subject, error });
            } catch (logError) {
              console.error("Could not log a sign-in email", logError instanceof Error ? logError.message : logError);
            }
          };
          void sendMail({ to: identifier, ...mail }).then(
            () => log(),
            (error: unknown) => {
              const message = error instanceof Error ? error.message : String(error);
              console.error("Sign-in email failed to send", message);
              log(message);
            },
          );
        },
      }),
    ],
    callbacks: {
      redirect: ({ url, baseUrl }) => authRedirect(url, baseUrl),
      signIn({ user, email }) {
        // Request step is gated in sendVerificationRequest; the callback step must re-check (account may be deactivated since).
        if (email?.verificationRequest) return true;
        return user.email ? checkSignIn(db, user.email, env.ADMIN_EMAIL).ok : false;
      },
      session({ session, user }) {
        return { ...session, user: { ...session.user, id: user.id, role: user.role, isActive: user.isActive } };
      },
    },
  };
}

// Lazy config: env and DB are touched per request, never at build time.
export const { handlers, auth, signIn, signOut } = NextAuth(() => buildConfig());
