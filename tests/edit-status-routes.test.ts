import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { createTestDb } from "./helpers/db";

let db: Db;
let session: { id: string } | null = null;
let share: { ok: true; statement: unknown } | { ok: false; limited: boolean } = { ok: false, limited: false };

vi.mock("@/server/db/client", async (original) => ({ ...(await original<object>()), getDb: () => db }));
vi.mock("@/server/auth/session", () => ({ getSessionUser: async () => session }));
vi.mock("@/server/share/access", () => ({ requireShareAccess: async () => share }));

const { GET: memberGet } = await import("@/app/api/statements/[id]/edit-status/route");
const { GET: shareGet } = await import("@/app/api/s/[token]/edit-status/route");

let ana: typeof s.users.$inferSelect;
let st: typeof s.statements.$inferSelect;

beforeEach(() => {
  db = createTestDb();
  ana = db.insert(s.users).values({ email: "a@x.co", name: "Ana" }).returning().get();
  const sub = db.insert(s.subscriptions).values({ name: "P", refPrefix: "PP", feeMinor: 100 }).returning().get();
  st = db
    .insert(s.statements)
    .values({ reference: "PP-1", userId: ana.id, subscriptionId: sub.id, period: "2026-10", subscriptionName: "P", amountMinor: 100, outstandingMinor: 100, currency: "PHP", issuedAt: new Date(), dueAt: new Date() })
    .returning()
    .get();
  session = null;
  share = { ok: false, limited: false };
});

const call = (get: typeof memberGet, id: string) => get(new Request("http://x"), { params: Promise.resolve({ id, token: id }) } as never);

describe("edit-status routes", () => {
  it("member route: 401 signed out, 404 for someone else's statement, status for the owner", async () => {
    expect((await call(memberGet, st.id)).status).toBe(401);
    const other = db.insert(s.users).values({ email: "b@x.co", name: "Ben" }).returning().get();
    session = { id: other.id };
    expect((await call(memberGet, st.id)).status).toBe(404);
    session = { id: ana.id };
    const res = await call(memberGet, st.id);
    expect(await res.json()).toEqual({ locked: false, by: null, revision: 0, amountMinor: 100 });
    expect(res.headers.get("cache-control")).toBe("private, no-store");
  });

  it("share route: 404 for a bad link, 429 when limited, status for a good one", async () => {
    expect((await call(shareGet as never, "t")).status).toBe(404);
    share = { ok: false, limited: true };
    expect((await call(shareGet as never, "t")).status).toBe(429);
    share = { ok: true, statement: st };
    expect(await (await call(shareGet as never, "t")).json()).toMatchObject({ locked: false, amountMinor: 100 });
  });
});
