import type { createRateLimiter } from "./rate-limit";

type Limiter = ReturnType<typeof createRateLimiter>;

export type LoginDecision =
  /** Go ahead and ask Auth.js for a sign-in code. */
  | "SEND"
  /** This one client is asking too often: tell them to wait. */
  | "TOO_MANY";

/**
 * Decides what to do with a request for a sign-in code. Only the per-client limit lives here. The per-address
 * cooldown is in the database (`issueLoginCode`) and is never shown as an error, so nobody can use a visible limit
 * to lock someone else out: a request inside the cooldown gets the same "code sent" answer as any other.
 */
export function decideLoginAttempt(ip: string, limiter: Limiter): LoginDecision {
  return limiter.hit(ip).allowed ? "SEND" : "TOO_MANY";
}
