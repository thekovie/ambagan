import { describe, expect, it } from "vitest";
import { decideLoginAttempt } from "@/server/auth/login-attempt";
import { createRateLimiter } from "@/server/auth/rate-limit";

function setup() {
  let t = 1_000_000;
  return { limiter: createRateLimiter({ limit: 3, windowMs: 15 * 60_000, now: () => t }), advance: (ms: number) => (t += ms) };
}

describe("decideLoginAttempt", () => {
  it("sends until a client has asked too often, then tells that client to slow down", () => {
    const { limiter } = setup();
    for (let i = 0; i < 3; i++) expect(decideLoginAttempt("9.9.9.9", limiter)).toBe("SEND");
    expect(decideLoginAttempt("9.9.9.9", limiter)).toBe("TOO_MANY");
  });

  it("does not let one client's attempts get in the way of another's", () => {
    const { limiter } = setup();
    for (let i = 0; i < 4; i++) decideLoginAttempt("9.9.9.9", limiter);
    expect(decideLoginAttempt("5.5.5.5", limiter)).toBe("SEND");
  });

  it("lets the client back in once the window passes", () => {
    const { limiter, advance } = setup();
    for (let i = 0; i < 4; i++) decideLoginAttempt("9.9.9.9", limiter);
    advance(15 * 60_000 + 1);
    expect(decideLoginAttempt("9.9.9.9", limiter)).toBe("SEND");
  });
});
