import { describe, expect, it } from "vitest";
import {
  CODE_TTL_MS,
  generateCode,
  issueLoginCode,
  latestCodeCreatedAt,
  mintHandoffToken,
  verifyLoginCode,
} from "@/server/auth/login-code";
import { loginCodes, verificationTokens } from "@/server/db/schema";
import { createTestDb } from "./helpers/db";

const SECRET = "test-secret-test-secret-test-secret-123";
const EMAIL = "ana@example.com";
const T0 = new Date("2026-01-01T00:00:00Z");
const at = (ms: number) => new Date(T0.getTime() + ms);

function issued(db = createTestDb(), email = EMAIL, now = T0) {
  const code = issueLoginCode(db, email, now, SECRET, () => 654_321);
  return { db, code };
}

describe("generateCode", () => {
  it("is always six digits, keeping leading zeroes", () => {
    for (let i = 0; i < 300; i++) expect(generateCode()).toMatch(/^\d{6}$/);
    expect(generateCode(() => 42)).toBe("000042");
  });
});

describe("issueLoginCode", () => {
  it("stores only a keyed hash, never the code", () => {
    const { db, code } = issued();
    const rows = db.select().from(loginCodes).all();
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain(code!);
    expect(rows[0].codeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(rows[0].expiresAt.getTime()).toBe(T0.getTime() + CODE_TTL_MS);
  });

  it("refuses a second code inside the 60 second cooldown, and allows one after it", () => {
    const { db } = issued();
    expect(issueLoginCode(db, EMAIL, at(59_000), SECRET)).toBeNull();
    expect(issueLoginCode(db, EMAIL, at(60_000), SECRET)).toMatch(/^\d{6}$/);
  });

  it("invalidates the previous code when a new one is issued", () => {
    const { db, code: first } = issued();
    const second = issueLoginCode(db, EMAIL, at(61_000), SECRET, () => 123_456)!;
    expect(second).toBe("123456");
    expect(verifyLoginCode(db, EMAIL, first!, at(62_000), SECRET)).toBe(false);
    expect(verifyLoginCode(db, EMAIL, second, at(63_000), SECRET)).toBe(true);
  });

  it("answers the same for an unknown address: a row exists and the cooldown applies", () => {
    const { db } = issued(createTestDb(), "nobody@example.com");
    expect(db.select().from(loginCodes).all()).toHaveLength(1);
    expect(latestCodeCreatedAt(db, "nobody@example.com")?.getTime()).toBe(T0.getTime());
    expect(issueLoginCode(db, "nobody@example.com", at(1_000), SECRET)).toBeNull();
  });
});

describe("verifyLoginCode", () => {
  it("accepts the right code once and refuses a replay", () => {
    const { db, code } = issued();
    expect(verifyLoginCode(db, EMAIL, code!, at(5_000), SECRET)).toBe(true);
    expect(verifyLoginCode(db, EMAIL, code!, at(6_000), SECRET)).toBe(false);
  });

  it("refuses an expired code", () => {
    const { db, code } = issued();
    expect(verifyLoginCode(db, EMAIL, code!, at(CODE_TTL_MS), SECRET)).toBe(false);
  });

  it("allows five tries per code, then even the right code is refused", () => {
    const { db, code } = issued();
    const wrong = "000000";
    for (let i = 0; i < 5; i++) expect(verifyLoginCode(db, EMAIL, wrong, at(1_000 + i), SECRET)).toBe(false);
    expect(verifyLoginCode(db, EMAIL, code!, at(2_000), SECRET)).toBe(false);
  });

  it("refuses a code for another address", () => {
    const { db, code } = issued();
    issueLoginCode(db, "ben@example.com", T0, SECRET);
    expect(verifyLoginCode(db, "ben@example.com", code!, at(1_000), SECRET)).toBe(false);
  });

  it("counts failed tries across resends: ten failures lock the address for the window", () => {
    const db = createTestDb();
    let now = 0;
    for (let round = 0; round < 2; round++) {
      issueLoginCode(db, EMAIL, at(now), SECRET, () => 999_999);
      const wrong = "000000";
      for (let i = 0; i < 5; i++) verifyLoginCode(db, EMAIL, wrong, at(now + 1_000 + i), SECRET);
      now += 61_000;
    }
    const fresh = issueLoginCode(db, EMAIL, at(now), SECRET, () => 999_999)!;
    expect(verifyLoginCode(db, EMAIL, fresh, at(now + 1_000), SECRET)).toBe(false);
    // The window passes: the address can sign in again.
    const later = now + 15 * 60_000 + 1_000;
    const again = issueLoginCode(db, EMAIL, at(later), SECRET)!;
    expect(verifyLoginCode(db, EMAIL, again, at(later + 1_000), SECRET)).toBe(true);
  });

  it("does not count a successful sign-in as a failure", () => {
    const db = createTestDb();
    let now = 0;
    for (let i = 0; i < 12; i++) {
      const code = issueLoginCode(db, EMAIL, at(now), SECRET)!;
      expect(verifyLoginCode(db, EMAIL, code, at(now + 1_000), SECRET)).toBe(true);
      now += 61_000;
    }
  });

  it("lets only one of two identical attempts win", () => {
    const { db, code } = issued();
    const results = [verifyLoginCode(db, EMAIL, code!, at(1_000), SECRET), verifyLoginCode(db, EMAIL, code!, at(1_000), SECRET)];
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it("gives an unknown address the same refusal as a wrong code", () => {
    const db = createTestDb();
    expect(verifyLoginCode(db, "nobody@example.com", "123456", T0, SECRET)).toBe(false);
  });
});

describe("hand-off to Auth.js", () => {
  it("stores the hash Auth.js computes for its own links", async () => {
    const db = createTestDb();
    const token = mintHandoffToken(db, EMAIL, T0, SECRET);
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    const [row] = db.select().from(verificationTokens).all();
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${token}${SECRET}`));
    expect(row.token).toBe(Buffer.from(digest).toString("hex"));
    expect(row.identifier).toBe(EMAIL);
    expect(row.expires.getTime()).toBe(T0.getTime() + 60_000);
  });
});
