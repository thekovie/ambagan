// Scans the drawn set through the real payment form. A measurement, not a test: it only fails if the run breaks.
import { randomBytes } from "node:crypto";
import path from "node:path";
import { test, type Browser, type Page } from "@playwright/test";
import Database from "better-sqlite3";
import { draw, SAMPLES, type Labels, type Sample } from "./images";

const PAGES = 4;
const TIMED = ["gcash-light", "maya-light", "maribank-light", "bpi-light", "bdo-light"];
const FIELDS = ["reference", "amount", "date", "app"] as const;
const SUMMARY_NAMES: Record<keyof Labels, string> = { reference: "reference number", amount: "amount", date: "date and time", app: "paying app" };
const CONTROLS: Record<keyof Labels, string> = { reference: "transactionRef", amount: "amountPesos", date: "transactionDate", app: "sendingAppChoice" };

/** One signed-in member with one unpaid share, straight into the scratch database. Returns the session token. */
function seed(): string {
  const db = new Database(path.join(process.cwd(), "e2e", ".tmp", "ocr-bench", "ambagan.db"));
  db.pragma("busy_timeout = 5000");
  const now = Date.now();
  const insert = (table: string, row: Record<string, unknown>) => {
    const keys = Object.keys(row);
    db.prepare(`INSERT INTO "${table}" (${keys.map((k) => `"${k}"`)}) VALUES (${keys.map(() => "?")})`).run(...Object.values(row));
  };
  const token = randomBytes(32).toString("hex");
  db.transaction(() => {
    insert("user", { id: "bench", name: "Bench Member", email: "bench@e2e.test", role: "MEMBER", is_guest: 0, is_active: 1 });
    insert("payment_method", { id: "pm", kind: "CUSTOM", label: "GCash", account_name: "Jo A.", account_number: "09170000000", is_active: 1 });
    insert("subscription", { id: "sub", name: "Bench plan", ref_prefix: "BENCH", fee_minor: 12345, is_active: 1, kind: "MONTHLY" });
    insert("statement", {
      id: "st", reference: "BENCH-1", user_id: "bench", subscription_id: "sub", period: "2026-10", subscription_name: "Bench plan",
      amount_minor: 12345, outstanding_minor: 12345, currency: "PHP", issued_at: now, due_at: now + 7 * 86_400_000, status: "UNPAID", created_at: now,
    });
    insert("session", { sessionToken: token, userId: "bench", expires: now + 86_400_000 });
  })();
  db.close();
  return token;
}

interface Outcome {
  name: string;
  labels: Labels;
  read: Labels;
  warned: boolean;
  warns: boolean;
  seconds: number;
}

async function scan(browser: Browser, baseURL: string, token: string, sample: Sample): Promise<Outcome> {
  const context = await browser.newContext({ baseURL, timezoneId: "Asia/Manila" });
  await context.addCookies([{ name: "authjs.session-token", value: token, url: baseURL }]);
  const page = await context.newPage();
  try {
    await page.goto("/pay/st");
    const scanner = page.locator('section[aria-labelledby="scan-heading"]');
    const dataUrl = await page.evaluate(draw, sample);
    const mimeType = sample.jpeg ? "image/jpeg" : "image/png";
    const started = Date.now();
    await scanner.locator('input[type="file"]').setInputFiles({ name: "receipt", mimeType, buffer: Buffer.from(dataUrl.split(",")[1], "base64") });
    await scanner.getByRole("button", { name: "Scan another" }).or(scanner.getByRole("alert")).first().waitFor({ timeout: 150_000 });
    const seconds = (Date.now() - started) / 1000;
    return { name: sample.name, labels: sample.labels, warns: Boolean(sample.warns), seconds, ...(await readForm(page)) };
  } finally {
    await context.close();
  }
}

/** A field counts as filled only when the scanner says it filled it: the form starts with a prefilled amount, date and app. */
async function readForm(page: Page): Promise<{ read: Labels; warned: boolean }> {
  const status = (await page.locator('section[aria-labelledby="scan-heading"] [role="status"]').first().textContent()) ?? "";
  const filled = /Filled in: ([^.]*)\./.exec(status)?.[1].split(", ") ?? [];
  const read: Labels = { reference: null, amount: null, date: null, app: null };
  for (const field of FIELDS) {
    if (filled.includes(SUMMARY_NAMES[field])) read[field] = await page.locator(`[name="${CONTROLS[field]}"]`).inputValue();
  }
  return { read, warned: /failed|unsuccessful|pending|did not go through|didn.t go through|still processing/i.test(status) };
}

function report(outcomes: Outcome[], timed: Outcome[]): string {
  const row = (cells: (string | number)[]) => `| ${cells.join(" | ")} |`;
  const lines = [`Drawn receipts: ${outcomes.length} (${outcomes.filter((o) => o.labels.reference === null).length} unrelated)`, ""];
  lines.push(row(["Field", "Exact match", "Wrong value filled", "Nothing filled"]), row(["---", "---", "---", "---"]));
  for (const field of FIELDS) {
    const wanted = outcomes.filter((o) => o.labels[field] !== null);
    const exact = wanted.filter((o) => o.read[field] === o.labels[field]).length;
    const none = wanted.filter((o) => o.read[field] === null).length;
    const unwanted = outcomes.filter((o) => o.labels[field] === null && o.read[field] !== null).length;
    lines.push(row([field, `${exact} of ${wanted.length}`, wanted.length - exact - none + unwanted, none]));
  }
  const failing = outcomes.filter((o) => o.warns);
  const times = timed.map((o) => o.seconds).sort((a, b) => a - b);
  lines.push("", `Failed or pending receipts warned about: ${failing.filter((o) => o.warned).length} of ${failing.length}`);
  lines.push(`Time per scan, one at a time (${times.length} images): median ${times[Math.floor(times.length / 2)].toFixed(1)} s, slowest ${times[times.length - 1].toFixed(1)} s`);
  return lines.join("\n");
}

test("receipt reader benchmark", async ({ browser, baseURL }) => {
  const token = seed();
  const queue = [...SAMPLES];
  const outcomes: Outcome[] = [];
  await Promise.all(
    Array.from({ length: PAGES }, async () => {
      for (let sample = queue.shift(); sample; sample = queue.shift()) outcomes.push(await scan(browser, baseURL!, token, sample));
    }),
  );
  outcomes.sort((a, b) => SAMPLES.findIndex((s) => s.name === a.name) - SAMPLES.findIndex((s) => s.name === b.name));
  const timed: Outcome[] = [];
  for (const sample of SAMPLES.filter((s) => TIMED.includes(s.name))) timed.push(await scan(browser, baseURL!, token, sample));

  const misses = outcomes.flatMap((o) =>
    FIELDS.filter((f) => o.read[f] !== o.labels[f]).map((f) => `  ${o.name} ${f}: wanted ${o.labels[f]}, ${o.read[f] === null ? "nothing filled" : `filled ${o.read[f]}`}`),
  );
  console.log(`\n${report(outcomes, timed)}\n\nMisses:\n${misses.join("\n")}\n`);
});
