import "server-only";
import { createRateLimiter } from "./rate-limit";

const FIFTEEN_MINUTES = 15 * 60 * 1000;

/**
 * Sign-in code requests and code checks, per client IP. The per-address limits (60 second resend cooldown, failed tries
 * across codes) live in the database, see `login-code.ts`: they must be exact and survive restarts.
 */
export const loginIpLimiter = createRateLimiter({ limit: 20, windowMs: FIFTEEN_MINUTES });
export const verifyIpLimiter = createRateLimiter({ limit: 30, windowMs: FIFTEEN_MINUTES });
/** Bad or used-up invitation links, per client. Counting only these keeps people who share an address (an office, a phone network) from blocking each other. */
export const inviteIpLimiter = createRateLimiter({ limit: 20, windowMs: FIFTEEN_MINUTES });
