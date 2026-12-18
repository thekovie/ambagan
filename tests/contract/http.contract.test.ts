// Contract scenarios H-xx: black-box HTTP against the running dev server (tests/contract/run.sh starts it on :3300).
// Seeds users directly in the scratch DB; signs in by minting a hand-off token (the same shape the verify action mints).
import http from "node:http";
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { mintHandoffToken } from "@/server/auth/login-code";
import { openDb } from "@/server/db/client";
import { sessions, statements, subscriptions, users } from "@/server/db/schema";

const BASE = process.env.CONTRACT_BASE ?? "http://localhost:3300";
const SECRET = process.env.CONTRACT_SECRET ?? "";
const DB_FILE = process.env.CONTRACT_DB ?? "";

type Res = { status: number; headers: http.IncomingHttpHeaders; body: string };
function raw(path: string, headers: Record<string, string> = {}): Promise<Res> {
  return new Promise((resolve, reject) => {
    const u = new URL(BASE);
    const req = http.request({ host: u.hostname, port: u.port, path, headers, method: "GET", timeout: 20_000 }, (r) => {
      let body = "";
      r.on("data", (d) => (body += d));
      r.on("end", () => resolve({ status: r.statusCode ?? 0, headers: r.headers, body }));
    });
    req.on("timeout", () => req.destroy(new Error(`TIMEOUT ${path}`)));
    req.on("error", reject);
    req.end();
  });
}
/** Location with our own origin stripped, so relative and absolute forms compare equal. */
const lc = (r: Res) => String(r.headers.location ?? "").replace(BASE, "") || (r.headers.location ? "/" : "");
const offSite = (loc: string) => /^(\w+:)?\/\/|^\w+:/.test(loc) && !loc.startsWith(BASE);
const cookiesOf = (r: Res) => (r.headers["set-cookie"] ?? []).map((c) => c.split(";")[0]);
const sessionCookie = (r: Res) => cookiesOf(r).find((c) => c.startsWith("authjs.session-token="));

let db: ReturnType<typeof openDb>;
let ana: string, bob: string;
let anaStatement = "", bobStatement = "";

beforeAll(async () => {
  if (!SECRET || !DB_FILE) throw new Error("CONTRACT_SECRET / CONTRACT_DB not set: run through tests/contract/run.sh");
  const health = await raw("/api/health");
  if (health.status !== 200) throw new Error(`server not healthy: ${health.status}`);
  db = openDb(DB_FILE);
  const mk = (email: string, extra: Partial<typeof users.$inferInsert> = {}) => db.insert(users).values({ email, name: email.split("@")[0], ...extra }).returning().get().id;
  ana = mk("ana@http.test");
  bob = mk("bob@http.test");
  mk("off@http.test", { isActive: false });
  const plan = db.select().from(subscriptions).get();
  if (!plan) throw new Error("no default subscription seeded");
  const stmt = (userId: string, ref: string) =>
    db.insert(statements).values({ reference: ref, userId, subscriptionId: plan.id, period: "2026-12", subscriptionName: plan.name, amountMinor: 5000, outstandingMinor: 5000, currency: "PHP", issuedAt: new Date(), dueAt: new Date(Date.now() + 864e5) }).returning().get().id;
  anaStatement = stmt(ana, "CONTRACT-ANA-1");
  bobStatement = stmt(bob, "CONTRACT-BOB-1");
});

/** Redeems a fresh hand-off token like the browser does after verifyLoginCode. */
async function signIn(email: string, callbackUrl?: string) {
  const token = mintHandoffToken(db, email, new Date(), SECRET);
  const q = new URLSearchParams({ token, email, ...(callbackUrl === undefined ? {} : { callbackUrl }) });
  const res = await raw(`/api/auth/callback/nodemailer?${q}`);
  return { res, cookie: sessionCookie(res) };
}

describe("H-01 proxy redirect keeps the destination", () => {
  const cases: [string, string][] = [
    ["/statements/abc", "/login?next=%2Fstatements%2Fabc"],
    ["/statements/abc?x=1&y=2", "/login?next=%2Fstatements%2Fabc%3Fx%3D1%26y%3D2"],
    ["/dashboard", "/login?next=%2Fdashboard"],
    ["/payments", "/login?next=%2Fpayments"],
    ["/pay/ref1", "/login?next=%2Fpay%2Fref1"],
    ["/admin/payments", "/login?next=%2Fadmin%2Fpayments"],
    ["/settings", "/login?next=%2Fsettings"],
    ["/guide", "/login?next=%2Fguide"],
    ["/paymentsx", "/login"], // prefix match in the proxy, but not a valid destination
  ];
  it.each(cases)("signed out: %s", async (path, to) => {
    const r = await raw(path);
    expect([302, 303, 307, 308]).toContain(r.status);
    expect(lc(r)).toBe(to);
  });
  it("a client-sent x-next-path header cannot steer the redirect", async () => {
    const r = await raw("/statements/abc", { "x-next-path": "/admin/evil" });
    expect(lc(r)).toBe("/login?next=%2Fstatements%2Fabc");
  });
  it("traversal and encoded paths never produce an off-area next", async () => {
    for (const p of ["/statements/../api/x", "/statements/%2e%2e/api/x", "/statements%2f..%2fapi", "/dashboard/%2e%2e/%2e%2e/api"]) {
      const r = await raw(p);
      if (r.status >= 300 && r.status < 400) {
        const next = new URL(lc(r), BASE).searchParams.get("next");
        expect(next === null || next.startsWith("/statements") || next.startsWith("/dashboard"), `${p} -> ${lc(r)}`).toBe(true);
        expect(next ?? "").not.toMatch(/\.\.|%2e/i);
      }
    }
  });
  it("//evil.com and absolute-URL request targets do not redirect off-site", async () => {
    for (const p of ["//evil.com/dashboard", "//evil.com", "/\\evil.com"]) {
      const r = await raw(p);
      expect(offSite(lc(r)), `${p} -> ${lc(r)}`).toBe(false);
    }
  });
  it("a query value that contains an encoded & or # survives the round trip as one value", async () => {
    const r = await raw("/statements/abc?q=a%26b%3Dc%23d");
    const next = new URL(lc(r), BASE).searchParams.get("next");
    expect(next, lc(r)).toBe("/statements/abc?q=a%26b%3Dc%23d");
  });
  it("public pages are not redirected", async () => {
    for (const p of ["/login", "/api/health", "/privacy"]) expect((await raw(p)).status).toBe(200);
  });
});

describe("H-02 login page carries only a valid next", () => {
  it("valid next is in the form; unsafe ones are dropped", async () => {
    expect((await raw("/login?next=%2Fstatements%2Fabc")).body).toContain('value="/statements/abc"');
    for (const bad of ["%2F%2Fevil.com", "https%3A%2F%2Fevil.com", "%2Fapi%2Fx", "%2Fstatements%2F..%2Fapi"]) {
      const body = (await raw(`/login?next=${bad}`)).body;
      expect(body, bad).not.toMatch(/name="next"/);
      expect(body, bad).not.toMatch(/value="[^"]*evil\.com/);
    }
  });
});

describe("H-03 stale session handled consistently", () => {
  it("a cookie with no matching session goes to sign-in with the destination", async () => {
    const r = await raw("/statements/abc?x=1", { cookie: "authjs.session-token=stale" });
    expect([302, 303, 307, 308]).toContain(r.status);
    expect(lc(r)).toContain("/login?next=%2Fstatements%2Fabc%3Fx%3D1");
  });
  it("admin pages too", async () => {
    const r = await raw("/admin/payments", { cookie: "authjs.session-token=stale" });
    expect(lc(r)).toContain("/login?next=%2Fadmin%2Fpayments");
  });
  it("a forged x-next-path cannot change where a stale session returns", async () => {
    const r = await raw("/dashboard", { cookie: "authjs.session-token=stale", "x-next-path": "/admin/payments" });
    expect(lc(r)).toContain("/login?next=%2Fdashboard");
    expect(lc(r)).not.toContain("admin");
  });
  it("the sign-in page itself does not loop for a stale cookie", async () => {
    expect((await raw("/login?next=%2Fdashboard", { cookie: "authjs.session-token=stale" })).status).toBe(200);
  });
  it("a deactivated member with a live session row is treated as signed out (no redirect loop)", async () => {
    const id = db.insert(users).values({ email: `gone-${randomBytes(3).toString("hex")}@http.test`, isActive: false }).returning().get().id;
    const token = randomBytes(16).toString("hex");
    db.insert(sessions).values({ sessionToken: token, userId: id, expires: new Date(Date.now() + 864e5) }).run();
    const r = await raw("/dashboard", { cookie: `authjs.session-token=${token}` });
    expect(lc(r)).toContain("/login?next=%2Fdashboard");
    expect((await raw("/login", { cookie: `authjs.session-token=${token}` })).status).toBe(200);
  });
});

describe("H-04 callback: session, destination, role home", () => {
  it("lands on the destination with an HttpOnly Lax session cookie, and the page renders for that member", async () => {
    const { res, cookie } = await signIn("ana@http.test", `/statements/${anaStatement}`);
    expect(res.status).toBe(302);
    expect(lc(res)).toBe(`/statements/${anaStatement}`);
    expect(cookie).toBeTruthy();
    const flags = (res.headers["set-cookie"] ?? []).find((c) => c.startsWith("authjs.session-token="))!;
    expect(flags).toMatch(/HttpOnly/i);
    expect(flags).toMatch(/SameSite=Lax/i);
    const page = await raw(`/statements/${anaStatement}`, { cookie: cookie! });
    expect(page.status).toBe(200);
    expect(page.body).toContain("CONTRACT-ANA-1");
  });
  it("no destination: '/' routes a member to /dashboard and the admin to /admin/dashboard", async () => {
    const m = await signIn("ana@http.test", "/");
    expect(lc(m.res)).toBe("/");
    expect(lc(await raw("/", { cookie: m.cookie! }))).toMatch(/\/dashboard$/);
    const a = await signIn("admin@e2e.test");
    expect(a.cookie).toBeTruthy();
    expect(lc(a.res)).toBe("/");
    expect(lc(await raw("/", { cookie: a.cookie! }))).toMatch(/\/admin\/dashboard$/);
  });
  it("sessions persist: the cookie keeps working over repeated requests; session row exists", async () => {
    const { cookie } = await signIn("ana@http.test", "/dashboard");
    for (let i = 0; i < 3; i++) expect((await raw("/dashboard", { cookie: cookie! })).status).toBe(200);
    expect(db.select().from(sessions).where(eq(sessions.userId, ana)).all().length).toBeGreaterThan(0);
  });
  it("a session cookie minted the way the old (magic-link-only) build did still works", async () => {
    const token = randomBytes(16).toString("hex");
    db.insert(sessions).values({ sessionToken: token, userId: ana, expires: new Date(Date.now() + 864e5) }).run();
    expect((await raw("/dashboard", { cookie: `authjs.session-token=${token}` })).status).toBe(200);
  });
  it("signed-in visitors on /login go to a valid next, else role home", async () => {
    const { cookie } = await signIn("ana@http.test", "/dashboard");
    expect(lc(await raw(`/login?next=%2Fstatements%2F${anaStatement}`, { cookie: cookie! }))).toMatch(new RegExp(`/statements/${anaStatement}$`));
    expect(lc(await raw("/login?next=%2F%2Fevil.com", { cookie: cookie! }))).toMatch(/\/dashboard$/);
    expect(lc(await raw("/login", { cookie: cookie! }))).toMatch(/\/dashboard$/);
  });
  it.each(["https://evil.com", "//evil.com", "/\\evil.com", "/api/auth/signout", "/statements/../api/x"])("hostile callbackUrl %s never produces an off-site Location", async (bad) => {
    const { res } = await signIn("ana@http.test", bad);
    expect(lc(res) === "" || lc(res) === "/", `${bad} -> ${lc(res)}`).toBe(true);
  });
});

describe("H-05 authorization is still enforced after the redirect", () => {
  it("a member following an admin next gets no admin page", async () => {
    const { res, cookie } = await signIn("ana@http.test", "/admin/payments");
    expect(lc(res)).toBe("/admin/payments");
    for (const p of ["/admin/payments", "/admin/dashboard", "/admin/members", "/admin/settings"]) {
      const page = await raw(p, { cookie: cookie! });
      expect(page.status, p).toBe(404);
    }
  });
  it("another member's statement is a 404, not their data", async () => {
    const { cookie } = await signIn("ana@http.test", `/statements/${bobStatement}`);
    const page = await raw(`/statements/${bobStatement}`, { cookie: cookie! });
    // Next streams a not-found after the shell (loading.tsx), so the status may still read 200: the content is what matters.
    expect(page.body).not.toContain("CONTRACT-BOB-1");
    expect(page.body).toMatch(/NEXT_HTTP_ERROR_FALLBACK;404|could not be found|not found/i);
    const own = await raw(`/statements/${anaStatement}`, { cookie: cookie! });
    expect(own.status).toBe(200);
  });
  it("a non-existent statement id from a notification link is a 404 after sign-in", async () => {
    const { cookie } = await signIn("ana@http.test", "/statements/does-not-exist");
    expect((await raw("/statements/does-not-exist", { cookie: cookie! })).body).toMatch(/NEXT_HTTP_ERROR_FALLBACK;404|could not be found|not found/i);
  });
});

describe("H-06 hand-off token over real HTTP", () => {
  it("20 concurrent redemptions: exactly one session cookie, one session row", async () => {
    const token = mintHandoffToken(db, "ana@http.test", new Date(), SECRET);
    const before = db.select().from(sessions).where(eq(sessions.userId, ana)).all().length;
    const q = new URLSearchParams({ token, email: "ana@http.test", callbackUrl: "/" });
    const all = await Promise.all(Array.from({ length: 20 }, () => raw(`/api/auth/callback/nodemailer?${q}`)));
    expect(all.filter((r) => sessionCookie(r))).toHaveLength(1);
    expect(db.select().from(sessions).where(eq(sessions.userId, ana)).all().length).toBe(before + 1);
  });
  it("replay after success: refused", async () => {
    const token = mintHandoffToken(db, "ana@http.test", new Date(), SECRET);
    const q = new URLSearchParams({ token, email: "ana@http.test", callbackUrl: "/" });
    expect(sessionCookie(await raw(`/api/auth/callback/nodemailer?${q}`))).toBeTruthy();
    const again = await raw(`/api/auth/callback/nodemailer?${q}`);
    expect(sessionCookie(again)).toBeUndefined();
    expect(lc(again)).toContain("error=");
  });
  it("expired (61 s old) token: refused", async () => {
    const token = mintHandoffToken(db, "ana@http.test", new Date(Date.now() - 61_000), SECRET);
    const r = await raw(`/api/auth/callback/nodemailer?${new URLSearchParams({ token, email: "ana@http.test", callbackUrl: "/" })}`);
    expect(sessionCookie(r)).toBeUndefined();
  });
  it("deactivated member with a valid token: AccessDenied, no cookie, no session row", async () => {
    const off = db.select().from(users).where(eq(users.email, "off@http.test")).get()!;
    const { res, cookie } = await signIn("off@http.test", "/");
    expect(cookie).toBeUndefined();
    expect(lc(res)).toContain("/login/error?error=AccessDenied");
    expect(db.select().from(sessions).where(eq(sessions.userId, off.id)).all()).toHaveLength(0);
    expect((await raw(lc(res))).status).toBe(200);
  });
  it("unknown address with a (forged) valid token row still gets no session and no user", async () => {
    const { res, cookie } = await signIn("stranger@http.test", "/");
    expect(cookie).toBeUndefined();
    expect(lc(res)).toContain("error=");
    expect(db.select().from(users).where(eq(users.email, "stranger@http.test")).all()).toHaveLength(0);
  });
});

describe("H-07 Auth.js's own sign-in endpoints cannot be used to skip the action limits", () => {
  it("POST /api/auth/signin/nodemailer and /api/auth/signout are 404 and create no code rows", async () => {
    const csrfRes = await fetch(`${BASE}/api/auth/csrf`);
    const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
    const cookie = csrfRes.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    for (const path of ["/api/auth/signin/nodemailer", "/api/auth/signout", "/api/auth/callback/nodemailer"]) {
      const r = await fetch(`${BASE}${path}`, { method: "POST", redirect: "manual", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ csrfToken, email: "flood@direct.test", callbackUrl: "/" }) });
      expect(r.status, path).toBe(404);
    }
    expect(db.$client.prepare("select count(*) n from login_code where email = ?").get("flood@direct.test")).toEqual({ n: 0 });
  });
  it("a stale authjs.callback-url cookie cannot decide the landing page after a hand-off (callbackUrl omitted)", async () => {
    const token = mintHandoffToken(db, "ana@http.test", new Date(), SECRET);
    const q = new URLSearchParams({ token, email: "ana@http.test" });
    const r = await raw(`/api/auth/callback/nodemailer?${q}`, { cookie: "authjs.callback-url=https%3A%2F%2Fevil.com%2Fx" });
    expect(lc(r) === "" || lc(r) === "/", lc(r)).toBe(true);
  });
});
