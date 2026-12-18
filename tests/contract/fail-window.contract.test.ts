import { describe, expect, it } from "vitest";
import { pruneExpiredAuth } from "@/server/auth/cleanup";
import { issueLoginCode, verifyLoginCode } from "@/server/auth/login-code";
import { loginCodes } from "@/server/db/schema";
import { createTestDb } from "../helpers/db";

const SECRET = "contract-secret-contract-secret-123456";
const E = "ana@example.com";
const T0 = new Date("2026-01-01T00:00:00Z");
const at = (ms: number) => new Date(T0.getTime() + ms);
const SEC = 1000;
const MIN = 60_000;

describe("F-01 the 15-minute failed-try window survives the expired-row cleanup", () => {
  it("after 10 failed tries, a code requested at minute 11 (after the daily/periodic prune) is still locked", () => {
    const db = createTestDb();
    issueLoginCode(db, E, T0, SECRET, () => 111_111);
    for (let i = 0; i < 5; i++) verifyLoginCode(db, E, "999999", at(SEC), SECRET);
    issueLoginCode(db, E, at(61 * SEC), SECRET, () => 222_222);
    for (let i = 0; i < 5; i++) verifyLoginCode(db, E, "999999", at(62 * SEC), SECRET);
    pruneExpiredAuth(db, at(11 * MIN + 5 * SEC)); // what the scheduler's reconcile job does
    const fresh = issueLoginCode(db, E, at(11 * MIN + 6 * SEC), SECRET, () => 333_333)!;
    expect(db.select().from(loginCodes).all().length, "failed-try history was deleted").toBeGreaterThan(1);
    expect(verifyLoginCode(db, E, fresh, at(11 * MIN + 7 * SEC), SECRET), "locked for 15 min since the first failed code").toBe(false);
  });
});
