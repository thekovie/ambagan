// Contract scenarios for the login-code module. IDs (C-xx) match docs/contracts/auth-sign-in.md.
import { describe, expect, it } from "vitest";
import { generateCode, issueLoginCode, mintHandoffToken, secondsUntilResend, verifyLoginCode } from "@/server/auth/login-code";
import { loginCodes, verificationTokens } from "@/server/db/schema";
import { createTestDb } from "../helpers/db";

const SECRET = "contract-secret-contract-secret-123456";
const E = "ana@example.com";
const T0 = new Date("2026-01-01T00:00:00Z");
const at = (ms: number) => new Date(T0.getTime() + ms);
const SEC = 1000;
const MIN = 60_000;
const fixed = (n: number) => () => n;

function fresh(n = 123_456, email = E) {
  const db = createTestDb();
  const code = issueLoginCode(db, email, T0, SECRET, fixed(n))!;
  return { db, code };
}
const wrong = (db: ReturnType<typeof createTestDb>, n: number, t: Date, email = E) => {
  for (let i = 0; i < n; i++) expect(verifyLoginCode(db, email, "999999", t, SECRET)).toBe(false);
};

describe("C-01 code format", () => {
  it("is six digits, always, including leading zeros", () => {
    for (let i = 0; i < 3000; i++) expect(generateCode()).toMatch(/^\d{6}$/);
    expect(generateCode(fixed(0))).toBe("000000");
    expect(generateCode(fixed(7))).toBe("000007");
    expect(generateCode(fixed(999_999))).toBe("999999");
  });
  it("is not constant and uses the whole range (some leading zeros in 3000 draws)", () => {
    const codes = Array.from({ length: 3000 }, () => generateCode());
    expect(new Set(codes).size).toBeGreaterThan(2900);
    expect(codes.filter((c) => c.startsWith("0")).length).toBeGreaterThan(150);
  });
  it("a code with a leading zero verifies exactly as issued", () => {
    const { db, code } = fresh(42);
    expect(code).toBe("000042");
    expect(verifyLoginCode(db, E, "42", T0, SECRET)).toBe(false);
    expect(verifyLoginCode(db, E, "000042", T0, SECRET)).toBe(true);
  });
});

describe("C-02 keyed storage", () => {
  it("never stores the plaintext code and is keyed by the app secret", () => {
    const { db, code } = fresh();
    const row = db.select().from(loginCodes).get()!;
    expect(row.codeHash).not.toContain(code);
    expect(row.codeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(verifyLoginCode(db, E, code, T0, "another-secret-another-secret-123456")).toBe(false);
  });
  it("a code is bound to its address", () => {
    const db = createTestDb();
    issueLoginCode(db, "ana@example.com", T0, SECRET, fixed(111_111));
    issueLoginCode(db, "bob@example.com", T0, SECRET, fixed(222_222));
    expect(verifyLoginCode(db, "bob@example.com", "111111", T0, SECRET)).toBe(false);
  });
});

describe("C-03 ten-minute expiry", () => {
  it("accepted just inside 10 minutes, refused after", () => {
    const a = fresh();
    expect(verifyLoginCode(a.db, E, a.code, at(10 * MIN - SEC), SECRET)).toBe(true);
    const b = fresh();
    expect(verifyLoginCode(b.db, E, b.code, at(10 * MIN + SEC), SECRET)).toBe(false);
  });
  it("expires_at is created_at + 10 minutes", () => {
    const { db } = fresh();
    const row = db.select().from(loginCodes).get()!;
    expect(row.expiresAt.getTime() - row.createdAt.getTime()).toBe(10 * MIN);
  });
});

describe("C-04 five attempts per code", () => {
  it("5th try may be the correct one", () => {
    const { db, code } = fresh();
    wrong(db, 4, at(SEC));
    expect(verifyLoginCode(db, E, code, at(2 * SEC), SECRET)).toBe(true);
  });
  it("6th try is refused even when correct", () => {
    const { db, code } = fresh();
    wrong(db, 5, at(SEC));
    expect(verifyLoginCode(db, E, code, at(2 * SEC), SECRET)).toBe(false);
    expect(verifyLoginCode(db, E, code, at(3 * SEC), SECRET)).toBe(false);
  });
});

describe("C-05 ten failed tries per address across resends", () => {
  it("resending does not reset the failed count", () => {
    const db = createTestDb();
    const c1 = issueLoginCode(db, E, T0, SECRET, fixed(111_111))!;
    wrong(db, 5, at(SEC));
    const c2 = issueLoginCode(db, E, at(61 * SEC), SECRET, fixed(222_222))!;
    expect(c2).toBe("222222");
    wrong(db, 5, at(62 * SEC));
    const c3 = issueLoginCode(db, E, at(125 * SEC), SECRET, fixed(333_333))!;
    expect(c3).toBe("333333"); // a code is still mailed (the link also still works), but codes are locked
    expect(verifyLoginCode(db, E, c3, at(126 * SEC), SECRET)).toBe(false);
    expect(verifyLoginCode(db, E, c1, at(127 * SEC), SECRET)).toBe(false);
  });
  it("nine failed tries across two codes still leave room for a correct one", () => {
    const db = createTestDb();
    issueLoginCode(db, E, T0, SECRET, fixed(111_111));
    wrong(db, 5, at(SEC));
    issueLoginCode(db, E, at(61 * SEC), SECRET, fixed(222_222));
    wrong(db, 4, at(62 * SEC));
    expect(verifyLoginCode(db, E, "222222", at(63 * SEC), SECRET)).toBe(true);
  });
  it("the lock is per address: another address is unaffected", () => {
    const db = createTestDb();
    issueLoginCode(db, E, T0, SECRET, fixed(111_111));
    issueLoginCode(db, "bob@example.com", T0, SECRET, fixed(555_555));
    wrong(db, 5, at(SEC));
    issueLoginCode(db, E, at(61 * SEC), SECRET, fixed(222_222));
    wrong(db, 5, at(62 * SEC));
    expect(verifyLoginCode(db, "bob@example.com", "555555", at(63 * SEC), SECRET)).toBe(true);
  });
  it("the lock lifts once the failed codes are older than 15 minutes", () => {
    const db = createTestDb();
    issueLoginCode(db, E, T0, SECRET, fixed(111_111));
    wrong(db, 5, at(SEC));
    issueLoginCode(db, E, at(61 * SEC), SECRET, fixed(222_222));
    wrong(db, 5, at(62 * SEC));
    const later = at(16 * MIN + 5 * SEC);
    const c = issueLoginCode(db, E, later, SECRET, fixed(444_444))!;
    expect(verifyLoginCode(db, E, c, at(16 * MIN + 6 * SEC), SECRET)).toBe(true);
  });
});

describe("C-06 sixty-second resend cooldown", () => {
  it("refuses a second code inside 60 s, allows one at 60 s, and does not disturb the open code", () => {
    const db = createTestDb();
    const c1 = issueLoginCode(db, E, T0, SECRET, fixed(111_111))!;
    expect(issueLoginCode(db, E, at(59 * SEC), SECRET, fixed(222_222))).toBeNull();
    expect(secondsUntilResend(db, E, at(30 * SEC))).toBe(30);
    expect(db.select().from(loginCodes).all()).toHaveLength(1);
    expect(issueLoginCode(db, E, at(60 * SEC), SECRET, fixed(222_222))).toBe("222222");
    expect(c1).toBe("111111");
  });
  it("a request inside the cooldown leaves the still-open code usable", () => {
    const db = createTestDb();
    const c1 = issueLoginCode(db, E, T0, SECRET, fixed(111_111))!;
    issueLoginCode(db, E, at(10 * SEC), SECRET, fixed(222_222));
    expect(verifyLoginCode(db, E, c1, at(20 * SEC), SECRET)).toBe(true);
  });
  it("cooldown is per address", () => {
    const db = createTestDb();
    issueLoginCode(db, E, T0, SECRET);
    expect(issueLoginCode(db, "bob@example.com", at(SEC), SECRET)).not.toBeNull();
  });
});

describe("C-07 a new code invalidates the old one", () => {
  it("old code refused, new one works", () => {
    const db = createTestDb();
    const c1 = issueLoginCode(db, E, T0, SECRET, fixed(111_111))!;
    const c2 = issueLoginCode(db, E, at(61 * SEC), SECRET, fixed(222_222))!;
    expect(verifyLoginCode(db, E, c1, at(62 * SEC), SECRET)).toBe(false);
    expect(verifyLoginCode(db, E, c2, at(63 * SEC), SECRET)).toBe(true);
  });
  it("invalidation marks rows instead of deleting them (the failed-try history survives a resend)", () => {
    const db = createTestDb();
    issueLoginCode(db, E, T0, SECRET, fixed(111_111));
    issueLoginCode(db, E, at(61 * SEC), SECRET, fixed(222_222));
    const rows = db.select().from(loginCodes).all();
    expect(rows).toHaveLength(2);
    expect(rows.filter((r) => r.invalidatedAt).length).toBe(1);
  });
});

describe("C-08 single use and replay", () => {
  it("second use of a consumed code is refused", () => {
    const { db, code } = fresh();
    expect(verifyLoginCode(db, E, code, at(SEC), SECRET)).toBe(true);
    expect(verifyLoginCode(db, E, code, at(2 * SEC), SECRET)).toBe(false);
    expect(db.select().from(loginCodes).get()!.consumedAt).not.toBeNull();
  });
  it("a consumed code does not count as a failed try toward the lock", () => {
    const db = createTestDb();
    for (let i = 0; i < 12; i++) {
      const t = at(i * 61 * SEC);
      const c = issueLoginCode(db, E, t, SECRET)!;
      expect(verifyLoginCode(db, E, c, at(i * 61 * SEC + SEC), SECRET)).toBe(true);
    }
  });
  it("refused attempts never create a session-grade hand-off token", () => {
    const { db } = fresh();
    verifyLoginCode(db, E, "000000", at(SEC), SECRET);
    expect(db.select().from(verificationTokens).all()).toHaveLength(0);
  });
});

describe("C-09 concurrent verifies of one correct code", () => {
  it("synchronous double verify: exactly one wins", async () => {
    const { db, code } = fresh();
    const results = await Promise.all(Array.from({ length: 20 }, async () => verifyLoginCode(db, E, code, at(SEC), SECRET)));
    expect(results.filter(Boolean)).toHaveLength(1);
  });
});

describe("C-10 hand-off token", () => {
  it("is stored hashed, expires in 60 s, and is unique per mint", () => {
    const db = createTestDb();
    const a = mintHandoffToken(db, E, T0, SECRET);
    const b = mintHandoffToken(db, E, T0, SECRET);
    expect(a).not.toEqual(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    const rows = db.select().from(verificationTokens).all();
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.token !== a && r.token !== b)).toBe(true);
    expect(rows[0].expires.getTime() - T0.getTime()).toBe(60 * SEC);
  });
});
