// Contract scenarios U-xx: the real sign-in UI in Chromium against the dev server (server actions, hand-off navigation,
// cookie, destination). Codes are read from the dev server's mail printout, like a person reads their inbox.
import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "@playwright/test";
import { createInvitation } from "@/server/auth/invitations";
import { openDb } from "@/server/db/client";
import { statements, subscriptions, users } from "@/server/db/schema";

const BASE = process.env.CONTRACT_BASE ?? "http://localhost:3300";
const LOG = process.env.CONTRACT_LOG ?? "";
const DB_FILE = process.env.CONTRACT_DB ?? "";
const BAD = "That code didn't work or has expired. Check it, or send a new one.";
const T = 15_000;

let browser: Browser;
let db: ReturnType<typeof openDb>;
const mk = (email: string, extra: Partial<typeof users.$inferInsert> = {}) => db.insert(users).values({ email, name: email.split("@")[0], ...extra }).returning().get();

beforeAll(async () => {
  if (!LOG || !DB_FILE) throw new Error("CONTRACT_LOG / CONTRACT_DB not set: run through tests/contract/run.sh");
  db = openDb(DB_FILE);
  browser = await chromium.launch({ channel: "chromium" });
}, 60_000);
afterAll(async () => {
  await browser?.close();
});

async function page(): Promise<Page> {
  const p = await (await browser.newContext({ baseURL: BASE })).newPage();
  p.setDefaultTimeout(T);
  return p;
}
/** Sign-in mails printed by the dev server to `email`, oldest first (other mail, e.g. statement notices, is ignored). */
function mailsTo(email: string): string[] {
  const log = fs.readFileSync(LOG, "utf8");
  return log.split("[mail:dev] to=").slice(1).filter((b) => b.startsWith(email) && b.includes("subject=Your ambagan sign-in code")).map((b) => b.slice(0, 3000));
}
async function codeFor(email: string, seen = 0): Promise<string> {
  const t0 = performance.now();
  for (;;) {
    const mails = mailsTo(email);
    if (mails.length > seen) return /(?<![\w])(\d{6})(?![\w])/.exec(mails[seen].split("subject=")[1] ?? mails[seen])![1];
    if (performance.now() - t0 > T) throw new Error(`TIMEOUT waiting for the sign-in mail to ${email}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}
async function asksForCode(p: Page, email: string, path = "/login") {
  await p.goto(path);
  await p.getByLabel("Email").fill(email);
  await p.getByRole("button", { name: "Email me a code" }).click();
  await p.getByRole("heading", { name: "Check your email" }).waitFor();
}

describe("U-01 code sign-in keeps the destination", () => {
  it("signed-out visit -> /login?next -> code step -> pasted code with spaces -> lands on the statement", async () => {
    const ana = mk("ana@ui.test");
    const plan = db.select().from(subscriptions).get()!;
    const sid = db.insert(statements).values({ reference: "UI-ANA-1", userId: ana.id, subscriptionId: plan.id, period: "2026-12", subscriptionName: plan.name, amountMinor: 5000, outstandingMinor: 5000, currency: "PHP", issuedAt: new Date(), dueAt: new Date(Date.now() + 864e5) }).returning().get().id;
    const p = await page();
    await p.goto(`/statements/${sid}`);
    await p.waitForURL(`**/login?next=%2Fstatements%2F${sid}`);
    await p.getByLabel("Email").fill("ana@ui.test");
    await p.getByRole("button", { name: "Email me a code" }).click();
    await p.getByRole("heading", { name: "Check your email" }).waitFor();
    // UX requirements: autofill attributes, focus, countdown, change-email link
    const input = p.getByLabel("Code");
    expect(await input.getAttribute("autocomplete")).toBe("one-time-code");
    expect(await input.getAttribute("inputmode")).toBe("numeric");
    expect(await input.evaluate((el) => el === document.activeElement)).toBe(true);
    await p.getByText(/Send a new code in (1:00|0:5\d)/).waitFor();
    await p.getByRole("button", { name: "Use a different email" }).waitFor();
    const code = await codeFor("ana@ui.test");
    await input.fill(` ${code.slice(0, 3)} ${code.slice(3)} `);
    await p.waitForURL(`**/statements/${sid}`);
    expect(await p.content()).toContain("UI-ANA-1");
    const cookies = await p.context().cookies();
    expect(cookies.find((c) => c.name === "authjs.session-token")).toMatchObject({ httpOnly: true, sameSite: "Lax" });
    await p.close();
  }, 90_000);
});

describe("U-02 wrong code feedback", () => {
  it("shows the shared message in role=alert, clears and refocuses the input, and the right code still works", async () => {
    mk("wrong@ui.test");
    const p = await page();
    await asksForCode(p, "wrong@ui.test");
    const code = await codeFor("wrong@ui.test");
    const input = p.getByLabel("Code");
    await input.fill(code === "000000" ? "111111" : "000000");
    await p.getByRole("alert").filter({ hasText: BAD }).waitFor();
    expect(await input.inputValue()).toBe("");
    expect(await input.evaluate((el) => el === document.activeElement)).toBe(true);
    expect(await input.isEnabled()).toBe(true);
    await input.fill(code);
    await p.waitForURL((u) => !u.pathname.startsWith("/login"));
    expect(new URL(p.url()).pathname).toBe("/dashboard");
    await p.close();
  }, 90_000);
});

describe("U-03 unknown and deactivated addresses look exactly like members", () => {
  it("same step, same copy, same countdown; no mail goes out", async () => {
    mk("off@ui.test", { isActive: false });
    mk("known@ui.test");
    const seen: Record<string, string> = {};
    for (const email of ["known@ui.test", "off@ui.test", "nobody@ui.test"]) {
      const p = await page();
      await asksForCode(p, email);
      const text = (await p.locator("main, body").first().innerText()).replaceAll(email, "<EMAIL>");
      seen[email] = text.replace(/Send a new code in \d:\d\d/, "Send a new code in <T>");
      expect(text).toMatch(/Send a new code in (1:00|0:5\d)/);
      await p.close();
    }
    expect(seen["off@ui.test"]).toBe(seen["known@ui.test"]);
    expect(seen["nobody@ui.test"]).toBe(seen["known@ui.test"]);
    await codeFor("known@ui.test");
    await new Promise((r) => setTimeout(r, 500));
    expect(mailsTo("off@ui.test")).toHaveLength(0);
    expect(mailsTo("nobody@ui.test")).toHaveLength(0);
  }, 90_000);
  it("wrong codes against a stranger give the same alert text as against a member", async () => {
    const p = await page();
    await asksForCode(p, "nobody@ui.test");
    await p.getByLabel("Code").fill("123456");
    await p.getByRole("alert").filter({ hasText: BAD }).waitFor();
    await p.close();
  }, 60_000);
});

describe("U-04 change email", () => {
  it("returns to step one with the address prefilled", async () => {
    mk("change@ui.test");
    const p = await page();
    await asksForCode(p, "change@ui.test");
    await p.getByRole("button", { name: "Use a different email" }).click();
    await p.getByRole("heading", { name: "Sign in" }).waitFor();
    expect(await p.getByLabel("Email").inputValue()).toBe("change@ui.test");
    await p.close();
  }, 60_000);
});

describe("U-05 role home and admin next", () => {
  it("admin with no next lands on /admin/dashboard", async () => {
    const p = await page();
    await asksForCode(p, "admin@e2e.test");
    await p.getByLabel("Code").fill(await codeFor("admin@e2e.test"));
    await p.waitForURL("**/admin/dashboard");
    await p.close();
  }, 90_000);
  it("a member following an admin next is signed in but gets the not-found page, not admin content", async () => {
    mk("adm-next@ui.test");
    const p = await page();
    await p.goto("/admin/payments");
    await p.waitForURL("**/login?next=%2Fadmin%2Fpayments");
    await p.getByLabel("Email").fill("adm-next@ui.test");
    await p.getByRole("button", { name: "Email me a code" }).click();
    await p.getByLabel("Code").fill(await codeFor("adm-next@ui.test"));
    await p.waitForURL("**/admin/payments");
    const html = await p.content();
    expect(html).toMatch(/NEXT_HTTP_ERROR_FALLBACK;404|could not be found|not found/i);
    await p.goto("/dashboard");
    expect(new URL(p.url()).pathname).toBe("/dashboard");
    await p.close();
  }, 90_000);
  it("unsafe next on the page is ignored: lands on role home", async () => {
    mk("evilnext@ui.test");
    const p = await page();
    await asksForCode(p, "evilnext@ui.test", "/login?next=%2F%2Fevil.com");
    await p.getByLabel("Code").fill(await codeFor("evilnext@ui.test"));
    await p.waitForURL((u) => !u.pathname.startsWith("/login"));
    expect(p.url()).toBe(`${BASE}/dashboard`);
    await p.close();
  }, 90_000);
});

describe("U-06 invitation acceptance", () => {
  it("accept -> code step with the invited address -> role home; reload shows Already accepted", async () => {
    const inv = mk("invited@ui.test");
    const { token } = createInvitation(db, { userId: inv.id, invitedBy: null });
    const p = await page();
    await p.goto(`/invite/${token}`);
    await p.getByRole("button", { name: "Accept and email me a code" }).click();
    await p.getByRole("heading", { name: "Check your email" }).waitFor();
    await p.getByText("invited@ui.test").first().waitFor();
    expect(await p.getByLabel("Email").count()).toBe(0); // address is fixed, not editable
    await p.getByLabel("Code").fill(await codeFor("invited@ui.test"));
    await p.waitForURL("**/dashboard");
    const q = await page();
    await q.goto(`/invite/${token}`);
    await q.getByRole("heading", { name: "Already accepted" }).waitFor();
    await p.close();
    await q.close();
  }, 90_000);
});

describe("U-07 sign out returns to /login", () => {
  it("signing out lands on the sign-in page and the cookie no longer opens /dashboard", async () => {
    mk("out@ui.test");
    const p = await page();
    await asksForCode(p, "out@ui.test");
    await p.getByLabel("Code").fill(await codeFor("out@ui.test"));
    await p.waitForURL("**/dashboard");
    await p.goto("/settings");
    await p.getByRole("button", { name: /sign out/i }).first().click();
    await p.waitForURL((u) => u.pathname === "/login");
    await p.goto("/dashboard");
    await p.waitForURL("**/login?next=%2Fdashboard");
    await p.close();
  }, 90_000);
});
