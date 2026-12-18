// Contract scenarios A-xx: the real server actions (requestLoginCode, verifyLoginCode, acceptInvite) and the real
// Auth.js callback, run in-process against a migrated in-memory DB. Only the Next runtime edges are replaced:
// request headers, redirect(), the mail transport (captured), and next-auth's wrapper (run through @auth/core).
import { NextRequest } from "next/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createInvitation } from "@/server/auth/invitations";
import { emailLogs, invitations, loginCodes, sessions, users, verificationTokens } from "@/server/db/schema";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";

const SECRET = "contract-actions-secret-0123456789abcdef";
const BASE = "http://localhost:3300";
type Mail = { to: string; subject: string; text: string; html: string };
const h = vi.hoisted(() => ({ db: null as unknown, ip: "10.0.0.1", mails: [] as { to: string; subject: string; text: string; html: string }[], sendMode: "ok" as "ok" | "fail" | "hang" }));
const getDbNow = () => h.db as ReturnType<typeof createTestDb>;

vi.mock("server-only", () => ({}));
vi.mock("@/server/db/client", async (importOriginal) => ({ ...(await importOriginal<object>()), getDb: () => h.db }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": h.ip }) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
}));
vi.mock("@/server/email/transport", () => ({
  sendMail: async (mail: { to: string; subject: string; text: string; html: string }) => {
    if (h.sendMode === "hang") return new Promise<void>(() => {});
    if (h.sendMode === "fail") throw new Error("SMTP connection refused");
    h.mails.push(mail);
  },
}));
vi.mock("next-auth", async () => {
  const { createRequire } = await import("node:module");
  const { pathToFileURL } = await import("node:url");
  const path = createRequire(createRequire(import.meta.url).resolve("next-auth")).resolve("@auth/core");
  const { Auth } = await import(/* @vite-ignore */ pathToFileURL(path).href);
  return {
    default: (config: () => object) => {
      const run = (req: Request) => Auth(req, { ...config(), basePath: "/api/auth" });
      const signIn = async (provider: string, opts: { email: string; redirectTo?: string }) => {
        const csrf = await run(new Request(`${BASE}/api/auth/csrf`));
        const { csrfToken } = (await csrf.json()) as { csrfToken: string };
        const cookie = csrf.headers.getSetCookie().map((c: string) => c.split(";")[0]).join("; ");
        const body = new URLSearchParams({ csrfToken, email: opts.email, callbackUrl: opts.redirectTo ?? "/" });
        const res = await run(new Request(`${BASE}/api/auth/signin/${provider}`, { method: "POST", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body }));
        return res.headers.get("location");
      };
      return { handlers: { GET: run, POST: run }, auth: async () => null, signIn, signOut: async () => {} };
    },
  };
});

const DAY = 86_400_000;
let base = Date.now();
let ipCounter = 0;
const setNow = (ms: number) => vi.setSystemTime(base + ms);

beforeAll(() => {
  Object.assign(process.env, { AUTH_SECRET: SECRET, APP_URL: BASE, ADMIN_EMAIL: "admin@e2e.test", NODE_ENV: "test" });
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  base = Date.now();
  h.db = createTestDb();
  h.mails.length = 0;
  h.sendMode = "ok";
  h.ip = `10.1.${Math.floor(++ipCounter / 250)}.${ipCounter % 250}`;
  const db = getDbNow();
  db.insert(users).values({ email: "ana@example.com", name: "Ana" }).run();
  db.insert(users).values({ email: "off@example.com", name: "Off", isActive: false }).run();
  db.insert(users).values({ email: "guest@example.com", name: "Guest", isGuest: true }).run();
});
afterEach(() => vi.useRealTimers());

async function until(cond: () => boolean, label: string, ms = 15_000) {
  const t0 = performance.now();
  while (!cond()) {
    if (performance.now() - t0 > ms) throw new Error(`TIMEOUT waiting for: ${label}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}
const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};
async function actions() {
  return import("@/app/(auth)/login/actions");
}
async function request(email: string, next?: string) {
  const { requestLoginCode } = await actions();
  return requestLoginCode({}, form(next ? { email, next } : { email }));
}
async function verify(email: string, code: string, next?: string) {
  const { verifyLoginCode } = await actions();
  return verifyLoginCode({}, form(next ? { email, code, next } : { email, code }));
}
const codeOf = (m: Mail) => /(?<![\w])(\d{6})(?![\w])/.exec(m.text)![1];
const linkOf = (m: Mail) => /https?:\/\/\S*\/api\/auth\/callback\/nodemailer\S*/.exec(m.text)![0];
async function mailTo(email: string, before = 0): Promise<Mail> {
  await until(() => h.mails.filter((m) => m.to === email).length > before, `mail to ${email}`);
  return h.mails.filter((m) => m.to === email)[before];
}
async function callback(pathAndQuery: string, cookie?: string) {
  const { handlers } = await import("@/server/auth/config");
  const url = pathAndQuery.startsWith("http") ? pathAndQuery : `${BASE}${pathAndQuery}`;
  return handlers.GET(new NextRequest(url, cookie ? { headers: { cookie } } : undefined));
}
const loc = (r: Response) => r.headers.get("location");
const sessionCount = () => getDbNow().select().from(sessions).all().length;
const BAD = "That code didn't work or has expired. Check it, or send a new one.";
const TOO_MANY = "Too many tries. Wait a few minutes, or use the link in the email.";
function dumpDb(): string {
  const sqlite = getDbNow().$client;
  const tables = sqlite.prepare("select name from sqlite_master where type='table'").all() as { name: string }[];
  return tables.map((t) => JSON.stringify(sqlite.prepare(`select * from "${t.name}"`).all())).join("\n");
}

describe("A-01 request: known member", () => {
  it("replies with the code step, mails code + link, logs a code-free subject", async () => {
    const r = await request("ana@example.com");
    expect(r).toEqual({ step: "code", email: "ana@example.com", next: undefined, resendIn: 60 });
    const mail = await mailTo("ana@example.com");
    expect(mail.subject).toBe("Your ambagan sign-in code");
    expect(codeOf(mail)).toMatch(/^\d{6}$/);
    expect(linkOf(mail)).toContain("/api/auth/callback/nodemailer");
    expect(getDbNow().select().from(loginCodes).all()).toHaveLength(1);
  });
  it("never leaves the plaintext code anywhere in the database (email_log subject, payload, error, any table)", async () => {
    await request("ana@example.com");
    const code = codeOf(await mailTo("ana@example.com"));
    await until(() => getDbNow().select().from(emailLogs).all().length === 1, "email_log row for the login mail");
    const log = getDbNow().select().from(emailLogs).get()!;
    expect(log).toMatchObject({ type: "LOGIN", subject: "Your ambagan sign-in code", payload: "{}", status: "SENT", lastError: null });
    expect(dumpDb()).not.toContain(code);
  });
  it("a failed send is logged without the code, and the reply is the same as for a successful one", async () => {
    h.sendMode = "fail";
    const r = await request("ana@example.com");
    expect(r).toMatchObject({ step: "code", resendIn: 60 });
    await until(() => getDbNow().select().from(emailLogs).all().length === 1, "FAILED email_log row");
    const log = getDbNow().select().from(emailLogs).get()!;
    expect(log.status).toBe("FAILED");
    expect(log.lastError).toBe("SMTP connection refused");
  });
  it("a hanging mail transport does not delay the reply (no timing oracle on membership)", async () => {
    h.sendMode = "hang";
    const r = await Promise.race([request("ana@example.com"), new Promise((res) => setTimeout(() => res("TIMEOUT: reply waited for SMTP"), 5000))]);
    expect(r).toMatchObject({ step: "code" });
  });
});

describe("A-02 request: enumeration safety", () => {
  const strangers = ["nobody@example.com", "off@example.com", "guest@example.com"];
  it("unknown, deactivated and guest addresses get the same reply as a member, a decoy row and no mail", async () => {
    const known = await request("ana@example.com");
    for (const email of strangers) {
      const r = await request(email);
      expect(r).toEqual({ ...known, email });
      expect(getDbNow().select().from(loginCodes).where(eq(loginCodes.email, email)).all()).toHaveLength(1);
    }
    await mailTo("ana@example.com");
    await new Promise((r) => setTimeout(r, 50));
    expect(h.mails.map((m) => m.to)).toEqual(["ana@example.com"]);
    expect(getDbNow().select().from(users).where(eq(users.email, "nobody@example.com")).all()).toHaveLength(0);
  });
  it("a repeat inside the cooldown gets the same reply shape and sends nothing, for member and stranger alike", async () => {
    await request("ana@example.com");
    await request("nobody@example.com");
    setNow(20_000);
    const a = await request("ana@example.com");
    const b = await request("nobody@example.com");
    expect(a).toEqual({ ...b, email: "ana@example.com" });
    expect(a.resendIn).toBe(40);
    await mailTo("ana@example.com");
    await new Promise((r) => setTimeout(r, 50));
    expect(h.mails).toHaveLength(1);
    expect(getDbNow().select().from(loginCodes).all()).toHaveLength(2);
  });
  it("wrong code: identical reply for member, unknown, deactivated and never-requested addresses", async () => {
    await request("ana@example.com");
    for (const e of strangers) await request(e);
    const replies = [];
    for (const e of ["ana@example.com", ...strangers, "never-asked@example.com"]) replies.push(await verify(e, "000000"));
    expect(new Set(replies.map((r) => JSON.stringify(r))).size).toBe(1);
    expect(replies[0]).toEqual({ error: BAD });
  });
  it("12 wrong codes: every reply (incl. after the 5-try and 10-fail caps) is identical for member and stranger; a correct code after the caps is refused identically", async () => {
    await request("ana@example.com");
    await request("nobody@example.com");
    const real = codeOf(await mailTo("ana@example.com"));
    for (let i = 0; i < 12; i++) {
      h.ip = `10.9.${ipCounter}.${i}`; // vary IP so only the per-address caps are under test
      const a = await verify("ana@example.com", i % 2 ? "111111" : "222222");
      const b = await verify("nobody@example.com", i % 2 ? "111111" : "222222");
      expect(a, `attempt ${i + 1}`).toEqual(b);
      expect(a).toEqual({ error: BAD });
    }
    h.ip = "10.9.9.9";
    expect(await verify("ana@example.com", real)).toEqual({ error: BAD });
  });
});

describe("A-03 verify: happy path and hand-off", () => {
  it("correct code -> hand-off URL -> real Auth.js callback sets a session cookie and lands on role home '/'", async () => {
    await request("ana@example.com");
    const code = codeOf(await mailTo("ana@example.com"));
    const v = await verify("ana@example.com", code);
    expect(v.error).toBeUndefined();
    const url = new URL(v.url!, BASE);
    expect(url.pathname).toBe("/api/auth/callback/nodemailer");
    expect(url.searchParams.get("email")).toBe("ana@example.com");
    expect(url.searchParams.get("callbackUrl")).toBe("/");
    const res = await callback(v.url!);
    expect(res.status).toBe(302);
    expect(loc(res)).toBe(`${BASE}/`);
    expect(res.headers.get("set-cookie")).toContain("authjs.session-token=");
    expect(sessionCount()).toBe(1);
    expect(getDbNow().select().from(users).where(eq(users.email, "ana@example.com")).get()!.emailVerified).not.toBeNull();
  });
  it("whitespace and separators in the pasted code are accepted; wrong lengths are refused", async () => {
    for (const [i, pasted] of [" {c} ", "{a} {b}", "\n{c}\n", "{a}-{b}", "{a} {b}", "{c}\t"].entries()) {
      h.db = createTestDb();
      getDbNow().insert(users).values({ email: "ana@example.com", name: "Ana" }).run();
      h.ip = `10.7.${ipCounter}.${i}`;
      h.mails.length = 0;
      await request("ana@example.com");
      const c = codeOf(await mailTo("ana@example.com"));
      const input = pasted.replace("{c}", c).replace("{a}", c.slice(0, 3)).replace("{b}", c.slice(3));
      const v = await verify("ana@example.com", input);
      expect(v.url, JSON.stringify(input)).toBeTruthy();
    }
    await request("ana@example.com");
  });
  it("too short, too long or empty codes are refused without touching the attempt counter", async () => {
    await request("ana@example.com");
    const c = codeOf(await mailTo("ana@example.com"));
    for (const bad of ["12345", c + "1", "", "abcdef", "   ", "12 34 5"]) expect(await verify("ana@example.com", bad)).toEqual({ error: BAD });
    expect(getDbNow().select().from(loginCodes).get()!.attempts).toBe(0);
    expect((await verify("ana@example.com", c)).url).toBeTruthy();
  });
  it("mixed-case address and code step email are normalised", async () => {
    const r = await request("ANA@Example.COM");
    expect(r.email).toBe("ana@example.com");
    const c = codeOf(await mailTo("ana@example.com"));
    expect((await verify("Ana@EXAMPLE.com", c)).url).toBeTruthy();
  });
  it("malformed input: missing/invalid email on request or verify, long email", async () => {
    const { requestLoginCode, verifyLoginCode } = await actions();
    for (const bad of ["", "nope", "a@b", "a@b.com,evil@x.com", "x".repeat(250) + "@example.com"]) {
      const r = await requestLoginCode({}, form({ email: bad }));
      expect(r.error, bad.slice(0, 20)).toBe("Enter a valid email address.");
      expect(r.step).toBeUndefined();
      expect(await verifyLoginCode({}, form({ email: bad, code: "123456" }))).toEqual({ error: BAD });
    }
    expect((await requestLoginCode({}, new FormData())).error).toBe("Enter a valid email address.");
    expect(await verifyLoginCode({}, new FormData())).toEqual({ error: BAD });
    expect(getDbNow().select().from(loginCodes).all()).toHaveLength(0);
  });
});

describe("A-04 attempts, expiry, replay through the action", () => {
  it("6th guess (the correct code) is refused and mints no hand-off token", async () => {
    await request("ana@example.com");
    const c = codeOf(await mailTo("ana@example.com"));
    for (let i = 0; i < 5; i++) expect(await verify("ana@example.com", c === "000001" ? "000002" : "000001")).toEqual({ error: BAD });
    expect(await verify("ana@example.com", c)).toEqual({ error: BAD });
    expect(getDbNow().select().from(verificationTokens).all().filter((t) => t.identifier === "ana@example.com" && t.expires.getTime() - Date.now() <= 60_000)).toHaveLength(0);
    expect(sessionCount()).toBe(0);
  });
  it("10 minutes: valid at 9:59, refused at 10:01", async () => {
    await request("ana@example.com");
    const c = codeOf(await mailTo("ana@example.com"));
    setNow(10 * 60_000 + 1000);
    expect(await verify("ana@example.com", c)).toEqual({ error: BAD });
    h.db = createTestDb();
    getDbNow().insert(users).values({ email: "ana@example.com", name: "Ana" }).run();
    h.mails.length = 0;
    setNow(0);
    await request("ana@example.com");
    const c2 = codeOf(await mailTo("ana@example.com"));
    setNow(9 * 60_000 + 59_000);
    expect((await verify("ana@example.com", c2)).url).toBeTruthy();
  });
  it("replay: the same code cannot be verified twice", async () => {
    await request("ana@example.com");
    const c = codeOf(await mailTo("ana@example.com"));
    expect((await verify("ana@example.com", c)).url).toBeTruthy();
    expect(await verify("ana@example.com", c)).toEqual({ error: BAD });
  });
  it("concurrent verifies of one correct code: exactly one hand-off, one session", async () => {
    await request("ana@example.com");
    const c = codeOf(await mailTo("ana@example.com"));
    const results = await Promise.all(Array.from({ length: 12 }, () => {
      return verify("ana@example.com", c);
    }));
    const wins = results.filter((r) => r.url);
    expect(wins).toHaveLength(1);
    expect(results.filter((r) => r.error === BAD || r.error === TOO_MANY)).toHaveLength(11);
    const res = await callback(wins[0].url!);
    expect(res.headers.get("set-cookie")).toContain("session-token=");
    expect(sessionCount()).toBe(1);
  });
  it("a new code invalidates the old; request inside cooldown does not", async () => {
    await request("ana@example.com");
    const c1 = codeOf(await mailTo("ana@example.com", 0));
    setNow(30_000);
    await request("ana@example.com"); // inside cooldown: nothing new
    expect(await verify("ana@example.com", "123123")).toEqual({ error: BAD });
    setNow(61_000);
    await request("ana@example.com");
    const c2 = codeOf(await mailTo("ana@example.com", 1));
    expect(c2).not.toBe(c1);
    expect(await verify("ana@example.com", c1)).toEqual({ error: BAD });
    expect((await verify("ana@example.com", c2)).url).toBeTruthy();
  });
  it("resending cannot reset the per-address failed-try limit (10 per 15 min)", async () => {
    await request("ana@example.com");
    for (let i = 0; i < 5; i++) await verify("ana@example.com", "000001");
    setNow(61_000);
    await request("ana@example.com");
    for (let i = 0; i < 5; i++) await verify("ana@example.com", "000001");
    setNow(122_000);
    await request("ana@example.com");
    const c3 = codeOf(await mailTo("ana@example.com", 2));
    h.ip = "10.8.8.8";
    expect(await verify("ana@example.com", c3)).toEqual({ error: BAD });
  });
});

describe("A-05 hand-off token", () => {
  async function handoff() {
    await request("ana@example.com");
    const c = codeOf(await mailTo("ana@example.com"));
    return (await verify("ana@example.com", c)).url!;
  }
  it("is single-use: the second redemption gets no session", async () => {
    const url = await handoff();
    expect((await callback(url)).headers.get("set-cookie")).toContain("session-token=");
    const again = await callback(url);
    expect(again.headers.get("set-cookie") ?? "").not.toContain("session-token=");
    expect(loc(again)).toContain("error=");
    expect(sessionCount()).toBe(1);
  });
  it("expires after 60 seconds", async () => {
    const url = await handoff();
    setNow(61_000);
    const res = await callback(url);
    expect(res.headers.get("set-cookie") ?? "").not.toContain("session-token=");
    expect(sessionCount()).toBe(0);
  });
  it("redeemed within 60 seconds still works", async () => {
    const url = await handoff();
    setNow(55_000);
    expect((await callback(url)).headers.get("set-cookie")).toContain("session-token=");
  });
  it("is bound to the address: the token with another email in the URL is refused", async () => {
    const url = new URL(await handoff(), BASE);
    url.searchParams.set("email", "off@example.com");
    const res = await callback(url.toString());
    expect(res.headers.get("set-cookie") ?? "").not.toContain("session-token=");
    expect(sessionCount()).toBe(0);
  });
  it("a tampered token is refused", async () => {
    const url = new URL(await handoff(), BASE);
    url.searchParams.set("token", "0".repeat(64));
    expect((await callback(url.toString())).headers.get("set-cookie") ?? "").not.toContain("session-token=");
  });
  it("20 concurrent redemptions of one token: exactly one session", async () => {
    const url = await handoff();
    const all = await Promise.all(Array.from({ length: 20 }, () => callback(url)));
    expect(all.filter((r) => (r.headers.get("set-cookie") ?? "").includes("session-token="))).toHaveLength(1);
    expect(sessionCount()).toBe(1);
  });
});

describe("A-06 deactivated after a code was issued", () => {
  it("a correct code gives no session and lands on AccessDenied", async () => {
    await request("ana@example.com");
    const c = codeOf(await mailTo("ana@example.com"));
    getDbNow().update(users).set({ isActive: false }).where(eq(users.email, "ana@example.com")).run();
    const v = await verify("ana@example.com", c);
    const res = v.url ? await callback(v.url) : null;
    if (res) {
      expect(loc(res)).toContain("error=AccessDenied");
      expect(res.headers.get("set-cookie") ?? "").not.toContain("session-token=");
    }
    expect(sessionCount()).toBe(0);
  });
  it("the emailed link of a deactivated member is also refused", async () => {
    await request("ana@example.com");
    const link = linkOf(await mailTo("ana@example.com"));
    getDbNow().update(users).set({ isActive: false }).where(eq(users.email, "ana@example.com")).run();
    const res = await callback(link);
    expect(loc(res)).toContain("error=AccessDenied");
    expect(sessionCount()).toBe(0);
  });
});

describe("A-07 destination preserved (code path and magic-link fallback)", () => {
  it("request returns next; verify puts it in callbackUrl; the callback lands there", async () => {
    const r = await request("ana@example.com", "/statements/abc?x=1");
    expect(r.next).toBe("/statements/abc?x=1");
    const c = codeOf(await mailTo("ana@example.com"));
    const v = await verify("ana@example.com", c, "/statements/abc?x=1");
    expect(new URL(v.url!, BASE).searchParams.get("callbackUrl")).toBe("/statements/abc?x=1");
    expect(loc(await callback(v.url!))).toBe(`${BASE}/statements/abc?x=1`);
  });
  it("emailed link carries next and lands there", async () => {
    await request("ana@example.com", "/payments");
    const link = linkOf(await mailTo("ana@example.com"));
    expect(decodeURIComponent(new URL(link).searchParams.get("callbackUrl")!)).toContain("/payments");
    const res = await callback(link);
    expect(loc(res)).toBe(`${BASE}/payments`);
    expect(res.headers.get("set-cookie")).toContain("session-token=");
  });
  it("link and code from the same email both work independently (link not killed by a code sign-in)", async () => {
    await request("ana@example.com");
    const m = await mailTo("ana@example.com");
    expect((await verify("ana@example.com", codeOf(m))).url).toBeTruthy();
    expect((await callback(linkOf(m))).headers.get("set-cookie")).toContain("session-token=");
  });
  it("magic link lives 30 minutes (not 10): valid at 29, refused at 31", async () => {
    await request("ana@example.com");
    const link = linkOf(await mailTo("ana@example.com"));
    setNow(29 * 60_000);
    const ok = await callback(link);
    expect(ok.headers.get("set-cookie")).toContain("session-token=");
  });
  it("magic link refused after 31 minutes", async () => {
    await request("ana@example.com");
    const link = linkOf(await mailTo("ana@example.com"));
    setNow(31 * 60_000);
    expect((await callback(link)).headers.get("set-cookie") ?? "").not.toContain("session-token=");
  });
  it.each([
    ["//evil.com", "/"], ["https://evil.com/x", "/"], ["/\\evil.com", "/"], ["/api/auth/signout", "/"], ["/statements/../api/x", "/"],
    ["/statements/%2e%2e/api", "/"], ["/paymentsx", "/"], ["/dashboard\r\nX: y", "/"],
  ])("unsafe next %j never reaches the hand-off or the link (lands on %s)", async (bad, expected) => {
    const r = await request("ana@example.com", bad);
    expect(r.next).toBeUndefined();
    const m = await mailTo("ana@example.com");
    const v = await verify("ana@example.com", codeOf(m), bad);
    expect(new URL(v.url!, BASE).searchParams.get("callbackUrl")).toBe("/");
    expect(loc(await callback(v.url!))).toBe(`${BASE}${expected}`);
    expect(loc(await callback(linkOf(m)))).toBe(`${BASE}/`);
  });
  it("callback with a hostile callbackUrl typed straight into the URL still lands on '/'", async () => {
    for (const bad of ["https://evil.com", "//evil.com", "/\\evil.com", "http://localhost:3300.evil.com/x", "javascript:alert(1)", "/api/x"]) {
      h.db = createTestDb();
      getDbNow().insert(users).values({ email: "ana@example.com", name: "Ana" }).run();
      const { mintHandoffToken } = await import("@/server/auth/login-code");
      const token = mintHandoffToken(getDbNow(), "ana@example.com", new Date(), SECRET);
      const res = await callback(`/api/auth/callback/nodemailer?${new URLSearchParams({ token, email: "ana@example.com", callbackUrl: bad })}`);
      // Auth.js core may itself reject a malformed callbackUrl (400, no redirect): also safe. What must never happen is an off-site Location.
      const to = loc(res);
      expect(to === null || to === `${BASE}/`, `${bad} -> ${to}`).toBe(true);
    }
  });
});

describe("A-08 per-IP limits", () => {
  it("request: the 21st request from one IP in 15 minutes is refused with the rate-limit copy, for any address", async () => {
    h.ip = "172.16.0.1";
    for (let i = 0; i < 20; i++) expect((await request(`u${i}@example.com`)).step).toBe("code");
    expect(await request("ana@example.com")).toEqual({ error: TOO_MANY });
    expect(await request("nobody@example.com")).toEqual({ error: TOO_MANY });
    expect(getDbNow().select().from(loginCodes).where(eq(loginCodes.email, "ana@example.com")).all()).toHaveLength(0);
    h.ip = "172.16.0.2";
    expect((await request("ana@example.com")).step).toBe("code");
  });
  it("verify: the 31st check from one IP in 15 minutes is refused even with the right code, and does not burn it", async () => {
    await request("ana@example.com");
    const c = codeOf(await mailTo("ana@example.com"));
    h.ip = "172.16.1.1";
    // 30 hits on other addresses so the per-address caps stay untouched
    for (let i = 0; i < 30; i++) await verify(`x${i}@example.com`, "000000");
    expect(await verify("ana@example.com", c)).toEqual({ error: TOO_MANY });
    h.ip = "172.16.1.2";
    expect((await verify("ana@example.com", c)).url).toBeTruthy();
  });
  it("the client-controlled head of X-Forwarded-For does not choose the limiter bucket", async () => {
    const { clientIp } = await import("@/server/auth/client-ip");
    expect(clientIp(new Headers({ "x-forwarded-for": "6.6.6.6, 9.9.9.9" }))).toBe("9.9.9.9");
  });
});

describe("A-09 invitation acceptance", () => {
  const invite = (email = "ana@example.com") => {
    const u = getDbNow().select().from(users).where(eq(users.email, email)).get()!;
    return createInvitation(getDbNow(), { userId: u.id, invitedBy: null }).token;
  };
  it("accept -> code step with the invited email fixed, one mail, then the code signs in", async () => {
    const { acceptInvite } = await import("@/app/(auth)/invite/[token]/actions");
    const r = await acceptInvite(invite());
    expect(r).toMatchObject({ step: "code", email: "ana@example.com" });
    expect(r.resendIn).toBeGreaterThan(0);
    const m = await mailTo("ana@example.com");
    expect(m.subject).toBe("Your ambagan sign-in code");
    expect(getDbNow().select().from(invitations).get()!.acceptedAt).not.toBeNull();
    const v = await verify("ana@example.com", codeOf(m));
    expect(loc(await callback(v.url!))).toBe(`${BASE}/`);
    expect(sessionCount()).toBe(1);
  });
  it("reload after accepting: second use is refused and goes back to the invite page", async () => {
    const { acceptInvite } = await import("@/app/(auth)/invite/[token]/actions");
    const t = invite();
    await acceptInvite(t);
    await expect(acceptInvite(t)).rejects.toThrow(`REDIRECT:/invite/${t}`);
  });
  it("invalid, expired and deactivated-member invitations are refused with no code issued", async () => {
    const { acceptInvite } = await import("@/app/(auth)/invite/[token]/actions");
    await expect(acceptInvite("not-a-token")).rejects.toThrow("REDIRECT:/invite/not-a-token");
    const t = invite();
    setNow(8 * DAY);
    await expect(acceptInvite(t)).rejects.toThrow(/REDIRECT/);
    setNow(0);
    const off = invite("off@example.com");
    await expect(acceptInvite(off)).rejects.toThrow(/REDIRECT/);
    expect(getDbNow().select().from(loginCodes).all()).toHaveLength(0);
    expect(h.mails).toHaveLength(0);
  });
  it("20 bad invite tokens from one IP lock that IP out of even a good invite", async () => {
    const { acceptInvite } = await import("@/app/(auth)/invite/[token]/actions");
    h.ip = "172.16.2.1";
    for (let i = 0; i < 20; i++) await expect(acceptInvite(`bad${i}`)).rejects.toThrow(/REDIRECT/);
    const good = invite();
    await expect(acceptInvite(good)).rejects.toThrow(/REDIRECT/);
    expect(getDbNow().select().from(invitations).get()!.acceptedAt).toBeNull();
  });
});

describe("A-10 admin bootstrap keeps working", () => {
  it("ADMIN_EMAIL gets a code, signs in as ADMIN", async () => {
    const r = await request("admin@e2e.test");
    expect(r.step).toBe("code");
    const m = await mailTo("admin@e2e.test");
    const v = await verify("admin@e2e.test", codeOf(m));
    expect(loc(await callback(v.url!))).toBe(`${BASE}/`);
    expect(getDbNow().select().from(users).where(eq(users.email, "admin@e2e.test")).get()!.role).toBe("ADMIN");
  });
});
