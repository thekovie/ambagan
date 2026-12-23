import { eq, like } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { erasedEmail } from "@/lib/guest";
import { listParticipants } from "@/server/bills";
import type { Db } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { MAX_ALIASES, rememberAliases, setAliases } from "@/server/members/aliases";
import { listMembers } from "@/server/members/service";
import { createTestDb } from "./helpers/db";

let db: Db;
let admin: typeof s.users.$inferSelect;
let liza: typeof s.users.$inferSelect;
let jose: typeof s.users.$inferSelect;

const person = (name: string, extra: Partial<typeof s.users.$inferInsert> = {}) =>
  db.insert(s.users).values({ name, email: `${crypto.randomUUID()}@example.com`, ...extra }).returning().get();

beforeEach(() => {
  db = createTestDb();
  admin = person("Boss", { role: "ADMIN" });
  liza = person("Liza Ramos");
  jose = person("José Cruz", { isGuest: true });
});

const set = (userId: string, aliases: string[], actorId = admin.id) => setAliases(db, { userId, aliases, actorId });
const remember = (pairs: { userId: string; alias: string }[], actorId = admin.id) => rememberAliases(db, { pairs, actorId });
const stored = (userId: string) => listMembers(db).find((m) => m.id === userId)!.aliases;
const logs = () => db.select().from(s.auditLogs).where(like(s.auditLogs.action, "member.nickname%")).all();

describe("setAliases", () => {
  it("replaces the list, cleaning each name and dropping blanks, repeats and the person's own name", () => {
    expect(set(liza.id, ["Lisa"])).toEqual({ ok: true });
    expect(set(liza.id, ["  Liz\u200B ", "", "LIZ", "liza  ramos", "Zang"])).toEqual({ ok: true });
    expect(stored(liza.id)).toEqual(["Liz", "Zang"]);
    expect(set(liza.id, [""])).toEqual({ ok: true });
    expect(stored(liza.id)).toEqual([]);
  });

  it("refuses another person's nickname, whatever the case or accents, and changes nothing", () => {
    set(jose.id, ["Péps"]);
    set(liza.id, ["Lisa"]);
    expect(set(liza.id, ["Liz", " PEPS "])).toEqual({ ok: false, error: "TAKEN", alias: "PEPS", owner: "José Cruz" });
    expect(stored(liza.id)).toEqual(["Lisa"]);
  });

  it("refuses another active person's name", () => {
    expect(set(liza.id, ["jose cruz"])).toEqual({ ok: false, error: "TAKEN", alias: "jose cruz", owner: "José Cruz" });
  });

  it("keeps a deactivated person's nickname theirs, but frees their name", () => {
    const old = person("Nico Santos");
    set(old.id, ["Nix"]);
    db.update(s.users).set({ isActive: false }).where(eq(s.users.id, old.id)).run();
    expect(set(liza.id, ["nix"])).toEqual({ ok: false, error: "TAKEN", alias: "nix", owner: "Nico Santos" });
    expect(set(liza.id, ["Nico Santos"])).toEqual({ ok: true });
  });

  it("keeps a nickname the person already has after someone else takes it as a name", () => {
    set(liza.id, ["Lisa"]);
    person("Lisa");
    expect(set(liza.id, ["Lisa", "Liz"])).toEqual({ ok: true });
    expect(stored(liza.id)).toEqual(["Lisa", "Liz"]);
  });

  it("allows 80 characters and ten nicknames, no more", () => {
    const names = Array.from({ length: MAX_ALIASES }, (_, i) => `Nick ${i}`);
    expect(set(liza.id, names)).toEqual({ ok: true });
    expect(set(liza.id, [...names, "One more"])).toEqual({ ok: false, error: "LIMIT" });
    expect(set(liza.id, ["a".repeat(80)])).toEqual({ ok: true });
    expect(set(liza.id, ["a".repeat(81)])).toMatchObject({ ok: false, error: "INVALID" });
  });

  it("is admin only, and refuses unknown and erased people", () => {
    expect(set(liza.id, ["Lisa"], jose.id)).toEqual({ ok: false, error: "FORBIDDEN" });
    expect(set("nope", ["Lisa"])).toEqual({ ok: false, error: "NOT_FOUND" });
    const gone = person("Former member", { isActive: false });
    db.update(s.users).set({ email: erasedEmail(gone.id) }).where(eq(s.users.id, gone.id)).run();
    expect(set(gone.id, ["Lisa"])).toEqual({ ok: false, error: "ERASED" });
    expect(remember([{ userId: gone.id, alias: "Lisa" }])).toMatchObject({ ok: true, results: [{ ok: false, error: "ERASED" }] });
  });

  it("records only a count, and nothing when nothing changed", () => {
    set(liza.id, ["Secretname", "Liz"]);
    set(liza.id, ["Secretname", "Liz"]);
    expect(logs()).toHaveLength(1);
    expect(logs()[0]).toMatchObject({ actorId: admin.id, entityType: "user", entityId: liza.id, metadata: '{"count":2}' });
  });
});

describe("rememberAliases", () => {
  it("adds each name by itself and says who a refused one belongs to", () => {
    set(jose.id, ["Pepe"]);
    expect(
      remember([
        { userId: liza.id, alias: "Lisa" },
        { userId: liza.id, alias: "pepe" },
        { userId: liza.id, alias: "Boss" },
        { userId: liza.id, alias: " HOST " },
        { userId: liza.id, alias: "lisa" },
        { userId: liza.id, alias: "Liza Ramos" },
        { userId: liza.id, alias: "  " },
        { userId: jose.id, alias: "Lisa" },
        { userId: "nope", alias: "Zed" },
      ]),
    ).toEqual({
      ok: true,
      results: [
        { userId: liza.id, alias: "Lisa", ok: true },
        { userId: liza.id, alias: "pepe", ok: false, error: "TAKEN", owner: "José Cruz" },
        { userId: liza.id, alias: "Boss", ok: false, error: "TAKEN", owner: "Boss" },
        { userId: liza.id, alias: "HOST", ok: false, error: "RESERVED" },
        { userId: liza.id, alias: "lisa", ok: true },
        { userId: liza.id, alias: "Liza Ramos", ok: true },
        { userId: liza.id, alias: "", ok: false, error: "INVALID" },
        { userId: jose.id, alias: "Lisa", ok: false, error: "TAKEN", owner: "Liza Ramos" },
        { userId: "nope", alias: "Zed", ok: false, error: "NOT_FOUND" },
      ],
    });
    expect(stored(liza.id)).toEqual(["Lisa"]);
    expect(logs()).toHaveLength(2);
    expect(logs().every((l) => !l.metadata.includes("Lisa") && !l.metadata.includes("Pepe"))).toBe(true);
  });

  it("stops at ten, but repeating one they have still succeeds", () => {
    set(liza.id, Array.from({ length: MAX_ALIASES }, (_, i) => `Nick ${i}`));
    expect(remember([{ userId: liza.id, alias: "Extra" }, { userId: liza.id, alias: "nick 0" }])).toMatchObject({
      results: [{ ok: false, error: "LIMIT" }, { ok: true }],
    });
  });

  it("is admin only", () => {
    expect(remember([{ userId: liza.id, alias: "Lisa" }], liza.id)).toEqual({ ok: false, error: "FORBIDDEN" });
    expect(stored(liza.id)).toEqual([]);
  });
});

describe("listParticipants", () => {
  it("gives each person their own nicknames", () => {
    set(liza.id, ["Lisa", "Liz"]);
    const byId = new Map(listParticipants(db).map((p) => [p.id, p.aliases]));
    expect(byId.get(liza.id)).toEqual(["Lisa", "Liz"]);
    expect(byId.get(jose.id)).toEqual([]);
  });
});
