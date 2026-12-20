import { beforeEach, describe, expect, it } from "vitest";
import { draftFromSplitInput } from "@/lib/split/draft";
import { buildItemsSplitInput, buildSplitInput, type DraftMethod } from "@/lib/split";
import type { Db } from "@/server/db/client";
import { migrateDb, openDb } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { listMethodsForStatement, normalizeAllowedIds } from "@/server/payments/methods";
import { createSubscription, updateSubscription } from "@/server/subscriptions/service";
import { createTestDb, foldersUpTo } from "./helpers/db";

let db: Db;
let a: typeof s.paymentMethods.$inferSelect;
let b: typeof s.paymentMethods.$inferSelect;
let c: typeof s.paymentMethods.$inferSelect;

beforeEach(() => {
  db = createTestDb();
  const add = (label: string, over: Partial<typeof s.paymentMethods.$inferInsert> = {}) =>
    db.insert(s.paymentMethods).values({ kind: "GCASH", label, accountName: "K", accountNumber: "1", isActive: true, ...over }).returning().get();
  a = add("A");
  b = add("B", { sortOrder: 1 });
  c = add("C", { sortOrder: 2, isActive: false });
});

const plan = (allowed: string | null) => db.insert(s.subscriptions).values({ name: "P", refPrefix: "PP", feeMinor: 100, allowedMethodIds: allowed }).returning().get();

describe("listMethodsForStatement", () => {
  it("NULL means every active method", () => {
    expect(listMethodsForStatement(db, { billId: null, subscriptionId: plan(null).id }).map((m) => m.label)).toEqual(["A", "B"]);
  });
  it("a subset narrows, and a switched-off or removed method drops out", () => {
    const p = plan(JSON.stringify([b.id, c.id, "gone"]));
    expect(listMethodsForStatement(db, { billId: null, subscriptionId: p.id }).map((m) => m.label)).toEqual(["B"]);
  });
  it("a bill reads its own list and never the hidden one-off plan's", () => {
    const p = plan(JSON.stringify([a.id]));
    const bill = db.insert(s.bills).values({ id: crypto.randomUUID(), title: "T", totalMinor: 100, splitMethod: "EQUAL", splitInput: {}, splitResult: {}, dueAt: new Date(), createdBy: db.insert(s.users).values({ email: "x@x.co", name: "X" }).returning().get().id, allowedMethodIds: JSON.stringify([b.id]) } as never).returning().get();
    expect(listMethodsForStatement(db, { billId: bill.id, subscriptionId: p.id }).map((m) => m.label)).toEqual(["B"]);
  });
});

describe("normalizeAllowedIds", () => {
  it("stores null for all active, a list for fewer, and refuses none", () => {
    expect(normalizeAllowedIds(db, [a.id, b.id])).toEqual({ ok: true, value: null });
    expect(normalizeAllowedIds(db, [b.id])).toEqual({ ok: true, value: JSON.stringify([b.id]) });
    expect(normalizeAllowedIds(db, [])).toEqual({ ok: false });
    expect(normalizeAllowedIds(db, [c.id])).toEqual({ ok: false });
  });
});

describe("plan save", () => {
  const input = { name: "N", refPrefix: "NN", feeMinor: 100, issueDay: 1, dueDay: 10, paymentInstructions: null, penaltyMinor: 0, penaltyEveryDays: 1, penaltyCapMinor: null };
  it("needs one active method on create and update", () => {
    const admin = db.insert(s.users).values({ email: "ad@x.co", name: "Ad", role: "ADMIN" }).returning().get();
    expect(createSubscription(db, { ...input, methodIds: [] } as never, admin.id)).toMatchObject({ ok: false, error: "NO_METHOD" });
    const made = createSubscription(db, { ...input, methodIds: [b.id] } as never, admin.id);
    expect(made.ok).toBe(true);
    const id = db.select().from(s.subscriptions).all().find((x) => x.refPrefix === "NN")!.id;
    expect(updateSubscription(db, id, { ...input, methodIds: [] } as never, admin.id)).toMatchObject({ ok: false, error: "NO_METHOD" });
    expect(db.select().from(s.subscriptions).all().find((x) => x.refPrefix === "NN")?.allowedMethodIds).toBe(JSON.stringify([b.id]));
  });
});

describe("draftFromSplitInput", () => {
  const people = (ids: string[]) => ids.map((id, i) => ({ id, name: id, shares: String(i + 1), percent: String(50), amount: String(10 * (i + 1)) }));
  it.each<DraftMethod>(["EQUAL", "SHARES", "PERCENT", "EXACT"])("round-trips %s", (method) => {
    const ids = ["a", "b"];
    const total = method === "PERCENT" ? "100" : method === "EXACT" ? "30" : "100.50";
    const built = buildSplitInput({ method, totalText: total, people: people(ids) }) as { input: never };
    const draft = draftFromSplitInput(built.input);
    const rebuilt = buildSplitInput({ method: draft.method as DraftMethod, totalText: draft.totalText, people: ids.map((id) => ({ id, name: id, ...draft.rows[id] })) });
    expect(rebuilt).toEqual(built);
  });
  it("round-trips an itemised split", () => {
    const items = [{ id: "i1", label: "Pizza", priceText: "300.50", assignees: ["a", "b"] }];
    const extras = [{ id: "e1", kind: "TAX" as const, label: "", mode: "PERCENT" as const, valueText: "12", allocate: "PROPORTIONAL" as const }];
    const built = buildItemsSplitInput({ people: people(["a", "b"]), items, extras, receiptText: "" }) as { input: never };
    const draft = draftFromSplitInput(built.input);
    expect(buildItemsSplitInput({ people: people(["a", "b"]), items: draft.items, extras: draft.extras, receiptText: draft.receiptText })).toEqual(built);
  });
});

describe("migration 0006", () => {
  it("gives existing bills and plans NULL methods, revision 0 and no lock", () => {
    const old = openDb(":memory:");
    migrateDb(old, foldersUpTo(6));
    const run = (sql: string) => old.$client.prepare(sql).run();
    run("insert into user (id, email, name, role) values ('u', 'u@x.co', 'U', 'ADMIN')");
    run("insert into subscription (id, name, ref_prefix, fee_minor) values ('sp', 'S', 'SP', 100)");
    run("insert into bill (id, title, total_minor, split_method, split_input, split_result, due_at, created_by, currency) values ('b', 'T', 100, 'EQUAL', '{}', '{}', 1, 'u', 'PHP')");
    migrateDb(old);
    const bill = old.$client.prepare("select allowed_method_ids a, revision r, editing_until e, editing_by w from bill").get();
    expect(bill).toEqual({ a: null, r: 0, e: null, w: null });
    expect(old.$client.prepare("select allowed_method_ids a from subscription").get()).toEqual({ a: null });
  });
});
