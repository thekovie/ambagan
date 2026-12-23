import { expect, test, type Browser, type Page } from "@playwright/test";
import { endReminderWait, endResendCooldown, makeStatementLate, startBillingThisMonth } from "./db";
import { codeIn, linkIn, matchingMails, waitForMail } from "./mail";

const BASE_URL = "http://localhost:3100";
const ADMIN = "admin@e2e.test";
const MEMBER = "ana@e2e.test";

async function newPage(browser: Browser, violations: string[]): Promise<Page> {
  const page = await (await browser.newContext({ baseURL: BASE_URL })).newPage();
  // The production CSP must not block anything the app needs, including the receipt scanner's worker and WebAssembly.
  page.on("console", (message) => {
    if (/content security policy/i.test(message.text())) violations.push(message.text());
  });
  return page;
}

const SIGN_IN_MAIL = /sign-in code/i;

/** Asks for a sign-in code on `loginPath` and returns the email that carried it (a fresh one, not an earlier one). */
async function requestCode(page: Page, email: string, loginPath = "/login") {
  endResendCooldown(email);
  const seen = matchingMails(email, SIGN_IN_MAIL).length;
  await page.goto(loginPath);
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Email me a code" }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
  return waitForMail(email, SIGN_IN_MAIL, 20_000, seen);
}

/** Signs in the way a person does: ask for a code, read it from the email, type it in. */
async function signIn(page: Page, email: string, loginPath = "/login"): Promise<void> {
  const mail = await requestCode(page, email, loginPath);
  await page.getByLabel("Code").fill(codeIn(mail));
  await expect(page).not.toHaveURL(/\/login/);
}

/** A receipt drawn in the browser (nothing is read from disk): synthetic, with a current Manila date. */
async function receiptPng(page: Page, amount: string, reference: string): Promise<Buffer> {
  const when = new Date(Date.now() - 60 * 60 * 1000);
  const dateLine = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Manila",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  })
    .format(when)
    .replace(/, (\d)/, " $1");
  const dataUrl = await page.evaluate(
    ({ lines }) => {
      const canvas = document.createElement("canvas");
      canvas.width = 900;
      canvas.height = 700;
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, 900, 700);
      ctx.fillStyle = "#000";
      ctx.font = "bold 44px Arial";
      lines.forEach((line, i) => ctx.fillText(line, 50, 90 + i * 95));
      return canvas.toDataURL("image/png");
    },
    { lines: ["GCash", "Express Send", "Sent via GCash", `Amount ${amount}`, `Ref No. ${reference}`, dateLine] },
  );
  return Buffer.from(dataUrl.split(",")[1], "base64");
}

/** A shop receipt drawn in the browser: item names on the left, prices right-aligned like a printed column. */
async function billPng(page: Page, rows: [string, string][]): Promise<Buffer> {
  const dataUrl = await page.evaluate(
    ({ rows }) => {
      const canvas = document.createElement("canvas");
      canvas.width = 900;
      canvas.height = 120 + rows.length * 80;
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = "#000";
      ctx.font = "bold 40px Arial";
      rows.forEach(([label, price], i) => {
        ctx.textAlign = "left";
        ctx.fillText(label, 40, 80 + i * 80);
        ctx.textAlign = "right";
        ctx.fillText(price, 860, 80 + i * 80);
      });
      return canvas.toDataURL("image/png");
    },
    { rows },
  );
  return Buffer.from(dataUrl.split(",")[1], "base64");
}

const DEADLINE_MS = 15_000;

/** Runs `step` but fails with the scenario's name if it has not finished within the deadline (a hang is named, not a bare timeout). */
async function within<T>(scenario: string, step: () => Promise<T>, ms = DEADLINE_MS): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${scenario}: not done within ${ms} ms`)), ms);
  });
  try {
    return await Promise.race([step(), late]);
  } finally {
    clearTimeout(timer);
  }
}

/** On the edit page: sets the total, walks to the last step and saves. The page's own revision was pinned when it opened. */
async function saveEditedTotal(page: Page, total: string): Promise<void> {
  await page.getByLabel("Total you paid (₱)").fill(total);
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("button", { name: "Save changes" }).click();
}

test.describe.configure({ mode: "serial" });

test("a member is invited, pays with a scanned receipt, and the admin verifies it", async ({ browser }) => {
  const violations: string[] = [];
  const admin = await newPage(browser, violations);
  const member = await newPage(browser, violations);
  let statementPath = "";

  await test.step("the admin signs in with an emailed code", async () => {
    await signIn(admin, ADMIN);
    await admin.goto("/admin/dashboard");
    await expect(admin.getByRole("heading", { level: 1 })).toBeVisible();
    // A brand-new admin is told what to do first, one step at a time.
    await expect(admin.getByRole("heading", { name: "Get set up" })).toBeVisible();
    await expect(admin.getByText("0 of 3 done")).toBeVisible();
    await expect(admin.getByRole("link", { name: /Add a payment method/ })).toBeVisible();
  });

  await test.step("the admin switches on a payment method members can pay", async () => {
    await admin.goto("/admin/settings");
    // Nothing is pre-made: the admin adds the method themselves, and it opens ready to set up.
    await admin.getByLabel("Add a payment method").fill("GCash");
    await admin.getByRole("button", { name: "Add", exact: true }).click();
    const gcash = admin.getByRole("region", { name: "GCash" });
    await expect(gcash.getByLabel("Account holder")).toBeVisible();
    await gcash.getByLabel("Account holder").fill("Kovie D.");
    await gcash.getByLabel("Account number or identifier").fill("09171234567");
    await gcash.getByLabel("Show this to members").check();
    await gcash.getByRole("button", { name: "Save" }).click();
    await expect(admin.getByText("Saved", { exact: true })).toBeVisible();
  });

  await test.step("the admin invites a member, who is emailed an invitation", async () => {
    await admin.goto("/admin/members");
    // The page also has a form for friends without an account, so aim at the member form's own section.
    const addMember = admin.getByRole("region", { name: "Add a friend" });
    await addMember.getByLabel("Name").fill("Ana Reyes");
    await addMember.getByLabel("Email").fill(MEMBER);
    await addMember.getByRole("button", { name: "Add and send invite" }).click();
    await expect(admin.getByText(`Invitation emailed to ${MEMBER}.`)).toBeVisible();
  });

  await test.step("the member accepts the invitation and signs in", async () => {
    const invitation = await waitForMail(MEMBER, /invited/i);
    await member.goto(linkIn(invitation, `${BASE_URL}/invite/`));
    await expect(member.getByRole("heading", { name: "Hi Ana, you're in" })).toBeVisible();
    await member.getByRole("button", { name: "Accept and email me a code" }).click();
    await expect(member.getByRole("heading", { name: "Check your email" })).toBeVisible();
    const signInMail = await waitForMail(MEMBER, SIGN_IN_MAIL);
    await member.getByLabel("Code").fill(codeIn(signInMail));
    await expect(member).not.toHaveURL(/\/(login|invite)/);
    await expect(member.getByRole("heading", { name: "Hi, Ana" })).toBeVisible();
  });

  await test.step("the admin issues this month's statements; the member sees theirs", async () => {
    // Joining after the plan's due day means first billing next month (a rule with its own unit tests), so on most
    // days of the month this member would have nothing to pay yet. State the precondition: they joined earlier.
    startBillingThisMonth(MEMBER);
    await admin.goto("/admin/statements");
    await admin.getByRole("button", { name: "Generate missing statements" }).click();
    await expect(admin.getByText(/Created 1 statement/)).toBeVisible();
    await member.reload();
    await expect(member.getByText("₱50.00").first()).toBeVisible();
  });

  await test.step("the member scans a receipt and sends the payment for checking", async () => {
    await member.getByRole("link", { name: /Pay now/ }).first().click();
    await expect(member.getByRole("heading", { name: /Scan your receipt/ })).toBeVisible();
    // Reading happens on the device: nothing may be sent while it does.
    const sent: string[] = [];
    member.on("request", (request) => {
      // blob: is the preview reading the picked file from memory, not the network.
      if (request.url().startsWith("blob:")) return;
      if (request.method() !== "GET" || request.postData() !== null || !request.url().startsWith(BASE_URL)) sent.push(`${request.method()} ${request.url()}`);
    });
    const receipt = { name: "receipt.png", mimeType: "image/png", buffer: await receiptPng(member, "50.00", "7034 512 840193") };
    const pick = () => member.locator('input[type="file"]').setInputFiles(receipt);
    const reference = member.getByLabel("Reference number");

    await within("cancelling a scan returns to idle", async () => {
      await pick();
      await member.getByRole("button", { name: "Cancel" }).click();
      await expect(member.getByRole("button", { name: "Choose screenshot" })).toBeEnabled();
      await expect(member.getByRole("button", { name: "Choose screenshot" })).toBeFocused();
      await expect(member.getByRole("progressbar")).toHaveCount(0);
    });
    await expect(reference).toHaveValue("");

    await reference.fill("MINE12345678");
    await within("a scan keeps what was typed", async () => {
      await pick();
      await expect(member.getByText(/Filled in:/)).toBeVisible({ timeout: DEADLINE_MS });
    });
    await expect(reference).toHaveValue("MINE12345678");
    await expect(member.getByText("Receipt says 7034512840193")).toBeVisible();
    await expect(member.getByLabel("Amount sent (₱)")).toHaveValue("50.00");
    await member.getByRole("button", { name: "Use this" }).click();
    await expect(reference).toHaveValue("7034512840193");
    // The same reference as the receipt prints it, with spaces: there is nothing to correct.
    await reference.fill("7034 512 840193");
    await expect(member.getByText(/^Receipt says/)).toHaveCount(0, { timeout: 5_000 });
    expect(sent).toEqual([]);
    member.removeAllListeners("request");

    // Only one place to pay: there is nothing to choose, so the form does not ask.
    await expect(member.getByRole("radio", { name: /GCash/ })).toHaveCount(0);
    await member.getByRole("button", { name: "Send for checking" }).click();
    await expect(member.getByText("Payment sent")).toBeVisible();
    await expect(member).toHaveURL(/\/payments$/);
    await expect(member.getByText("Awaiting confirmation")).toBeVisible();
  });

  await test.step("emails go out: a confirmation to the member and a verification request to the admin", async () => {
    await waitForMail(MEMBER, /We got your payment report/);
    await waitForMail(ADMIN, /reported a payment of ₱50\.00/);
  });

  await test.step("the admin checks the money and approves", async () => {
    await admin.goto("/admin/payments");
    await expect(admin.getByText("Waiting for you (1)")).toBeVisible();
    await expect(admin.getByRole("link", { name: "Verify, 1 waiting" })).toBeVisible();
    await expect(admin.getByText("Ana Reyes").first()).toBeVisible();
    await admin.getByRole("button", { name: /Money arrived: approve/ }).click();
    await admin.getByRole("button", { name: /Sure\? Mark paid/ }).click();
    await expect(admin.getByText("Waiting for you (0)")).toBeVisible();
    // The dock's count follows the queue without a manual reload.
    await expect(admin.getByRole("link", { name: "Verify", exact: true })).toBeVisible();
  });

  await test.step("the member sees it paid and is emailed", async () => {
    await member.goto("/payments");
    await expect(member.getByText("Approved")).toBeVisible();
    await member.goto("/statements");
    await expect(member.getByText("Paid", { exact: true }).first()).toBeVisible();
    await waitForMail(MEMBER, /Payment confirmed/);
  });

  await test.step("people move around with the floating dock (there is no sidebar)", async () => {
    // Member: the dock is the main navigation, and the current page is marked.
    await member.goto("/dashboard");
    const memberDock = member.getByRole("navigation", { name: "Main" });
    await memberDock.getByRole("link", { name: "Statements" }).click();
    await expect(member).toHaveURL(/\/statements$/);
    await expect(memberDock.getByRole("link", { name: "Statements" })).toHaveAttribute("aria-current", "page");
    await memberDock.getByRole("link", { name: "History" }).click();
    await expect(member).toHaveURL(/\/payments$/);

    // Admin: the things done most (overview, ambag, verify) are in the dock, the rest behind "More".
    await admin.goto("/admin/dashboard");
    const adminDock = admin.getByRole("navigation", { name: "Admin" });
    await expect(adminDock.getByRole("link", { name: "Overview" })).toHaveAttribute("aria-current", "page");
    await expect(adminDock.getByRole("link", { name: "Ambag" })).toBeVisible();
    // By now a payment method, a friend and statements exist, so the setup guide has done its job and goes away.
    await expect(admin.getByRole("heading", { name: "Get set up" })).toBeHidden();
    await adminDock.getByRole("button", { name: "More" }).click();
    await admin.getByRole("navigation", { name: "More admin pages" }).getByRole("link", { name: "Members" }).click();
    await expect(admin).toHaveURL(/\/admin\/members$/);

    // Account menu: sign out lives here on every screen size.
    await member.getByRole("button", { name: "Account menu" }).click();
    await expect(member.getByRole("menuitem", { name: "Sign out" })).toBeVisible();
    await member.keyboard.press("Escape");
    await expect(member.getByRole("menuitem", { name: "Sign out" })).toBeHidden();
  });

  await test.step("an ambag: the admin splits a bill with a friend who has no account, who pays through a private link", async () => {
    await admin.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await admin.goto("/admin/ambag/new");
    // A wizard: one step at a time, and it says what is missing instead of letting you go on half-filled.
    await expect(admin.getByRole("heading", { name: "What was it for?" })).toBeVisible();
    await expect(admin.getByRole("button", { name: "Next" })).toBeDisabled();
    await expect(admin.getByText("Say what it was for.")).toBeVisible();
    await admin.getByLabel("Name it so friends recognise it").fill("Karaoke night");
    await admin.getByLabel("Total you paid (₱)").fill("600");
    await admin.getByRole("button", { name: "Next" }).click();
    await expect(admin.getByRole("heading", { name: "Who's in?" })).toBeFocused();
    await admin.getByRole("checkbox", { name: "Ana Reyes" }).check();
    await admin.getByText("Add a friend who has no account").click();
    await admin.getByLabel("Name", { exact: true }).fill("Tito Boy");
    await admin.getByRole("button", { name: "Add friend" }).click();
    await expect(admin.getByRole("checkbox", { name: /Tito Boy/ })).toBeChecked();
    await admin.getByRole("button", { name: "Next" }).click();
    // The last step recaps the bill, and going back keeps what was typed.
    await expect(admin.getByText(/Karaoke night · ₱600\.00 · 3 people/)).toBeVisible();
    await admin.getByRole("button", { name: /^The bill/ }).click();
    await expect(admin.getByLabel("Name it so friends recognise it")).toHaveValue("Karaoke night");
    await admin.getByRole("button", { name: "Next" }).click();
    await admin.getByRole("button", { name: "Next" }).click();
    // Admin, Ana and Tito split it equally: 200 each, and the form says so before anything is sent.
    await expect(admin.getByText("Balanced: ₱600.00 split between 3").first()).toBeVisible();
    await admin.getByRole("button", { name: "Create ambag" }).click();
    await expect(admin.getByRole("heading", { level: 1, name: "Karaoke night" })).toBeVisible();
    await expect(admin.getByText(/your own share is ₱200\.00/)).toBeVisible();

    // Tito has no email yet. Adding one (he stays a guest) emails him his share at once, with his private page.
    const titoRow = admin.getByRole("listitem").filter({ hasText: "Tito Boy" });
    await titoRow.getByText(/Add their email/).click();
    await titoRow.getByLabel("Email for Tito Boy").fill("tito@e2e.test");
    await titoRow.getByRole("button", { name: "Save and email" }).click();
    await expect(admin.getByText("Saved, and emailed to tito@e2e.test.")).toBeVisible();
    const request = await waitForMail("tito@e2e.test", /Your ambag for Karaoke night/);
    expect(linkIn(request, `${BASE_URL}/s/`)).toMatch(/\/s\//);
    await expect(titoRow.getByRole("button", { name: /Email reminder/ })).toBeVisible();

    // The guest's link, copied the way the admin would.
    await admin.getByRole("button", { name: "Copy link for Tito Boy" }).click();
    const link = await admin.evaluate(() => navigator.clipboard.readText());
    expect(link).toMatch(/\/s\/[0-9a-f-]{36}\.0\./);

    // A different browser with no session: sees only their own share, nobody else's, and can pay.
    const guest = await newPage(browser, violations);
    await guest.goto(link);
    await expect(guest.getByRole("heading", { level: 1, name: "Karaoke night" })).toBeVisible();
    await expect(guest.getByText("₱200.00").first()).toBeVisible();
    await expect(guest.locator("body")).not.toContainText("Ana");
    await guest.getByLabel("Reference number").fill("TITO 1234 5678");
    await guest.getByRole("button", { name: "Send for checking" }).click();
    await expect(guest.getByText(/You reported ₱200\.00 on .+ The admin will check that the money arrived\./)).toBeVisible();

    // The admin verifies it like any other payment, and the guest's page then reads as settled.
    await admin.goto("/admin/payments");
    await expect(admin.getByText("Waiting for you (1)")).toBeVisible();
    await expect(admin.getByText("Tito Boy").first()).toBeVisible();
    await admin.getByRole("button", { name: /Money arrived: approve/ }).click();
    await admin.getByRole("button", { name: /Sure\? Mark paid/ }).click();
    await expect(admin.getByText("Waiting for you (0)")).toBeVisible();
    await guest.reload();
    await expect(guest.getByText(/All settled/)).toBeVisible();

    // A tampered link is a plain 404, and replacing a link kills the old one at once.
    const tampered = await guest.goto(`${link.slice(0, -1)}${link.endsWith("A") ? "B" : "A"}`);
    expect(tampered?.status()).toBe(404);
    await admin.goto("/admin/ambag");
    await expect(admin.getByRole("heading", { level: 1, name: "Ambag" })).toBeVisible();
    await admin.getByRole("link", { name: /Karaoke night/ }).click();
    await admin.getByRole("button", { name: "Regenerate private link for Tito Boy" }).click();
    await admin.getByRole("button", { name: /Sure\? The old link stops working/ }).click();
    await expect.poll(async () => (await guest.goto(link))?.status()).toBe(404);
    await guest.context().close();

    // Later, the guest asks for an account: "Invite to join" keeps them as the same person, and the result stays on screen
    // even though their row moves from the guests list to the members list.
    await admin.goto("/admin/members");
    const guestsSection = admin.getByRole("region", { name: /Friends without an account/ });
    // He already has an email from the request above, so "Invite to join" needs nothing more.
    await guestsSection.getByRole("button", { name: /Invite to join/ }).click();
    await expect(admin.getByText(/Invitation emailed to tito@e2e\.test/)).toBeVisible();
    await expect(admin.getByRole("region", { name: /^Everyone/ }).getByRole("listitem").filter({ hasText: "Tito Boy" })).toBeVisible();
    await waitForMail("tito@e2e.test", /invited/i);
  });

  await test.step("an itemised ambag: each person pays for what they had, with service and delivery shared", async () => {
    await admin.goto("/admin/ambag/new");
    await admin.getByLabel("Name it so friends recognise it").fill("Pizza night");
    await admin.getByRole("button", { name: "Next" }).click();
    await admin.getByRole("checkbox", { name: "Ana Reyes" }).check();
    await admin.getByRole("button", { name: "Next" }).click();
    await admin.getByText("By items", { exact: true }).click();
    await admin.getByLabel("Name of item 1").fill("Large pizza");
    await admin.getByLabel("Price of Large pizza in pesos").fill("600");
    await admin.getByRole("group", { name: /Who shared Large pizza/ }).getByRole("button", { name: "Everyone" }).click();
    await admin.getByRole("button", { name: "Add an item" }).click();
    await admin.getByLabel("Name of item 2").fill("Beer bucket");
    await admin.getByLabel("Price of Beer bucket in pesos").fill("300");
    await admin.getByRole("group", { name: /Who shared Beer bucket/ }).getByRole("button", { name: "Ana Reyes" }).click();
    await admin.getByRole("group", { name: "Add a charge or discount" }).getByRole("button", { name: "Service charge" }).click();
    // Items 900, service charge 10% = 90, so 990 in all; the receipt total is checked against it.
    await admin.getByLabel("Total on the receipt (optional)").fill("1000");
    await expect(admin.getByText(/The receipt says ₱1,000\.00 but the items and extras add up to ₱990\.00/).first()).toBeVisible();
    await admin.getByLabel("Total on the receipt (optional)").fill("990");
    await expect(admin.getByText("Balanced: ₱990.00 split between 2").first()).toBeVisible();
    await admin.getByRole("button", { name: "Create ambag" }).click();
    await expect(admin.getByRole("heading", { level: 1, name: "Pizza night" })).toBeVisible();
    // Ana had half the pizza (300) and all the beer (300), plus 10% service: 660. The admin's share is 300 + 30 = 330.
    await expect(admin.getByText(/your own share is ₱330\.00/)).toBeVisible();

    // Ana sees how her own share was worked out, and only hers.
    await member.goto("/statements");
    await expect(member.getByText("Pizza night · Ambag")).toBeVisible();
    await member.getByRole("link", { name: /Pizza night/ }).click();
    await expect(member.getByRole("heading", { level: 1, name: "Pizza night" })).toBeVisible();
    await expect(member.getByRole("heading", { name: "How this was split" })).toBeVisible();
    await expect(member.getByText("Large pizza")).toBeVisible();
    await expect(member.getByText("Beer bucket")).toBeVisible();
    await expect(member.getByText("Service charge")).toBeVisible();
    await expect(member.getByText("₱660.00").first()).toBeVisible();
    await expect(member.getByText("Billing period")).toHaveCount(0);

    // Printed, it is a letterhead and the details: the dock and the toast area stay off the paper.
    await member.emulateMedia({ media: "print" });
    await expect(member.getByText("Statement of Account")).toBeVisible();
    await expect(member.locator(".dock")).toHaveCSS("display", "none");
    await expect(member.locator(".toast-viewport")).toHaveCSS("display", "none");
    await member.emulateMedia({ media: "screen" });
    await expect(member.getByRole("navigation", { name: "Main" })).toBeVisible();
  });

  await test.step("a photo of a receipt pre-fills the items, the service charge and the receipt total", async () => {
    await admin.goto("/admin/ambag/new");
    await admin.getByLabel("Name it so friends recognise it").fill("Lunch");
    await admin.getByRole("button", { name: "Next" }).click();
    await admin.getByRole("button", { name: "Next" }).click();
    await admin.getByText("By items", { exact: true }).click();
    // Items 350.00 + 285.50 + 60.00 = 695.50, plus 10% service charge 69.55, makes 765.05 in all.
    await admin.locator('section[aria-labelledby="bill-scan-heading"] input[type=file]').setInputFiles({
      name: "bill.png",
      mimeType: "image/png",
      buffer: await billPng(admin, [
        ["Sisig", "350.00"],
        ["Adobo", "285.50"],
        ["Rice", "60.00"],
        ["Service Charge 10%", "69.55"],
        ["TOTAL", "765.05"],
      ]),
    });
    await expect(admin.getByText(/Read 3 items and a total of ₱765\.05/)).toBeVisible({ timeout: 90_000 });
    await expect(admin.getByLabel("Total on the receipt (optional)")).toHaveValue("765.05");
    await expect(admin.getByLabel("Price of Sisig in pesos")).toHaveValue("350.00");
    await expect(admin.getByRole("button", { name: /^Remove Service charge/i })).toBeVisible();
    // Nobody is chosen for the scanned items yet: that is the admin's call.
    await expect(admin.getByText("Choose who shared").first()).toBeVisible();
  });

  await test.step("editing an ambag: a stale edit page is refused, and a stale pay page is told the new amount", async () => {
    await admin.goto("/admin/ambag/new");
    await admin.getByLabel("Name it so friends recognise it").fill("Edit race");
    await admin.getByLabel("Total you paid (₱)").fill("400");
    await admin.getByRole("button", { name: "Next" }).click();
    await admin.getByRole("checkbox", { name: "Ana Reyes" }).check();
    await admin.getByRole("button", { name: "Next" }).click();
    await admin.getByRole("button", { name: "Create ambag" }).click();
    await expect(admin.getByRole("heading", { level: 1, name: "Edit race" })).toBeVisible();
    const editPath = `${new URL(admin.url()).pathname}/edit`;

    // The member opens their pay page (₱200.00) and leaves it open.
    await member.goto("/statements");
    await member.getByRole("link", { name: /Edit race/ }).click();
    await member.getByRole("link", { name: /Pay now/ }).first().click();
    await expect(member.getByText("₱200.00").first()).toBeVisible();

    // (a) Two edit pages on the same ambag. Each pins the revision it opened at, so no reload is needed to make page A
    // stale (the 60 s refresh re-renders around the form but keeps the pinned revision): its save is refused by the server.
    const pageA = await admin.context().newPage();
    const pageB = await admin.context().newPage();
    await pageA.goto(editPath);
    await expect(pageA.getByLabel("Total you paid (₱)")).toBeVisible();
    await pageB.goto(editPath);
    await expect(pageB.getByLabel("Total you paid (₱)")).toBeVisible();
    await within("page B saves its edit", async () => {
      await saveEditedTotal(pageB, "600");
      await expect(pageB.getByText(/Friends whose amount or due date changed/)).toBeVisible();
    });
    await within("page A's stale save is refused", async () => {
      await saveEditedTotal(pageA, "800");
      await expect(pageA.getByRole("alert").filter({ hasText: "changed somewhere else" })).toBeVisible();
    });
    await pageA.close();
    await pageB.close();

    // (b) The member's page still shows ₱200.00. Sending is refused with the new amount, the message stays, and the card follows.
    await member.getByLabel("Reference number").fill("RACE 0001 0002");
    await within("the stale pay page is refused", async () => {
      await member.getByRole("button", { name: "Send for checking" }).click();
      await expect(member.getByRole("alert").filter({ hasText: "The amount just changed to ₱300.00" })).toBeVisible();
    });
    await member.waitForTimeout(3_000);
    await expect(member.getByRole("alert").filter({ hasText: "The amount just changed to ₱300.00" })).toBeVisible();
    await within("the statement card shows the new amount", () => expect(member.getByText("₱300.00").first()).toBeVisible());
  });

  await test.step("mark as paid: a guest in full, a friend in part, then undo and review a report", async () => {
    await admin.goto("/admin/ambag/new");
    await admin.getByLabel("Name it so friends recognise it").fill("Cash night");
    await admin.getByLabel("Total you paid (₱)").fill("900");
    await admin.getByRole("button", { name: "Next" }).click();
    await admin.getByRole("checkbox", { name: "Ana Reyes" }).check();
    await admin.getByText("Add a friend who has no account").click();
    await admin.getByLabel("Name", { exact: true }).fill("Lola Nena");
    await admin.getByRole("button", { name: "Add friend" }).click();
    await expect(admin.getByRole("checkbox", { name: /Lola Nena/ })).toBeChecked();
    await admin.getByRole("button", { name: "Next" }).click();
    await admin.getByRole("button", { name: "Create ambag" }).click();
    await expect(admin.getByRole("heading", { level: 1, name: "Cash night" })).toBeVisible();
    const billPath = new URL(admin.url()).pathname;

    const row = (name: string) => admin.getByRole("listitem").filter({ hasText: name }).first();
    const markAsPaid = (name: string) => row(name).locator("summary").filter({ hasText: "Mark as paid" });

    await within("a guest is marked as paid in one press", async () => {
      await markAsPaid("Lola Nena").click();
      await row("Lola Nena").getByRole("button", { name: /I received ₱300\.00/ }).click();
      await expect(row("Lola Nena").getByText("Paid", { exact: true })).toBeVisible();
      await expect(markAsPaid("Lola Nena")).toHaveCount(0);
    });

    await within("a part payment, then the rest from the same open panel", async () => {
      await markAsPaid("Ana Reyes").click();
      await row("Ana Reyes").getByLabel("Amount received").fill("100");
      await row("Ana Reyes").getByLabel("The rest is still owed").check();
      await row("Ana Reyes").getByRole("button", { name: /I received ₱100\.00/ }).click();
      await expect(row("Ana Reyes").getByText("Received ₱100.00 · ₱200.00 left")).toBeVisible();
      await expect(row("Ana Reyes").getByText("Partly paid")).toBeVisible();
      await expect(row("Ana Reyes").getByLabel("Amount received")).toHaveValue("200.00");
      await row("Ana Reyes").getByRole("button", { name: /I received ₱200\.00/ }).click();
      await expect(row("Ana Reyes").getByText("Paid", { exact: true })).toBeVisible();
    });

    await within("the second payment is undone", async () => {
      const second = row("Ana Reyes").locator("li").filter({ hasText: "₱200.00 · Not specified" });
      await second.locator("summary").click();
      await second.getByLabel("Why? (the member sees this)").fill("Recorded twice");
      await second.getByRole("button", { name: "Undo payment" }).click();
      await second.getByRole("button", { name: "Sure? Undo payment" }).click();
      await expect(row("Ana Reyes").getByText("Received ₱100.00 · ₱200.00 left")).toBeVisible();
      await expect(row("Ana Reyes").getByText("Reason: Recorded twice")).toBeVisible();
    });
    await waitForMail(MEMBER, /payment was reversed/);

    await member.goto("/statements");
    await expect(member.getByText("₱100.00 of ₱300.00 paid")).toBeVisible();
    await member.getByRole("link", { name: /Cash night/ }).click();
    await member.getByRole("link", { name: /Pay now/ }).first().click();
    await member.getByLabel("Reference number").fill("CASH 7777 8888");
    await member.getByRole("button", { name: "Send for checking" }).click();
    await expect(member).toHaveURL(/\/payments/);

    await within("Review payment lands on that card", async () => {
      await admin.goto(billPath);
      await row("Ana Reyes").getByRole("link", { name: /Review payment/ }).click();
      await expect(admin).toHaveURL(/\/admin\/payments#.+/);
      const card = admin.locator(`[id="${new URL(admin.url()).hash.slice(1)}"]`);
      await expect(card).toContainText("Ana Reyes");
      await expect(card).toBeInViewport();
      await expect(card).toBeFocused();
      expect(await card.evaluate((el) => el.matches(":target"))).toBe(true);
      // Its top, with the person's name, is clear of the sticky header.
      const header = await admin.getByRole("banner").boundingBox();
      await expect.poll(async () => (await card.boundingBox())!.y).toBeGreaterThanOrEqual(header!.y + header!.height);
    });
  });

  await test.step("two ways to pay: the pick is kept after an error, a decline is resubmitted, and both people get an acknowledgment", async () => {
    await admin.goto("/admin/payments");
    await admin.getByRole("button", { name: /Money arrived: approve/ }).click();
    await admin.getByRole("button", { name: /Sure\? Mark paid/ }).click();
    await expect(admin.getByText("Waiting for you (0)")).toBeVisible();

    await admin.goto("/admin/settings");
    await admin.getByLabel("Add a payment method").fill("Maya");
    await admin.getByRole("button", { name: "Add", exact: true }).click();
    const maya = admin.getByRole("region", { name: "Maya" });
    await maya.getByLabel("Account holder").fill("Kovie D.");
    await maya.getByLabel("Account number or identifier").fill("09179999999");
    await maya.getByLabel("Show this to members").check();
    await maya.getByRole("button", { name: "Save" }).click();
    await expect(admin.getByText("Saved", { exact: true })).toBeVisible();

    await admin.goto("/admin/ambag/new");
    await admin.getByLabel("Name it so friends recognise it").fill("Remind night");
    await admin.getByLabel("Total you paid (₱)").fill("900");
    await admin.getByRole("button", { name: "Next" }).click();
    await admin.getByRole("checkbox", { name: "Ana Reyes" }).check();
    await admin.getByText("Add a friend who has no account").click();
    await admin.getByLabel("Name", { exact: true }).fill("Kuya Jun");
    await admin.getByRole("button", { name: "Add friend" }).click();
    await expect(admin.getByRole("checkbox", { name: /Kuya Jun/ })).toBeChecked();
    await admin.getByRole("button", { name: "Next" }).click();
    await admin.getByRole("button", { name: "Create ambag" }).click();
    await expect(admin.getByRole("heading", { level: 1, name: "Remind night" })).toBeVisible();
    const billPath = new URL(admin.url()).pathname;
    const row = (name: string) => admin.getByRole("listitem").filter({ hasText: name }).first();
    const subject = /Your ambag for Remind night/;
    await waitForMail(MEMBER, subject);

    await within("a bulk reminder says who it skipped, and one person can be reminded once the wait is over", async () => {
      // The email is marked sent just after the server takes it: reload until the card says so.
      await expect
        .poll(async () => {
          await admin.reload();
          return row("Ana Reyes").getByText(/^Emailed /).count();
        })
        .toBe(1);
      await admin.getByRole("button", { name: "Email everyone who still owes (2)" }).click();
      await admin.getByRole("button", { name: "Sure? Email 2 people" }).click();
      await expect(admin.getByText("Emailed 0. Skipped 2: 1 emailed in the last 24 hours, 1 has no email.")).toBeVisible();
      endReminderWait(MEMBER);
      const seen = matchingMails(MEMBER, subject).length;
      await row("Ana Reyes").getByRole("button", { name: "Email reminder to Ana Reyes" }).click();
      await expect(admin.getByText(`Emailed to ${MEMBER}.`)).toBeVisible();
      await waitForMail(MEMBER, subject, 20_000, seen);
    });

    await within("a bulk reminder emails everyone who can be emailed", async () => {
      await expect
        .poll(async () => {
          await admin.reload();
          return row("Ana Reyes").getByText(/^Emailed /).count();
        })
        .toBe(1);
      endReminderWait(MEMBER);
      const seen = matchingMails(MEMBER, subject).length;
      await admin.getByRole("button", { name: "Email everyone who still owes (2)" }).click();
      await admin.getByRole("button", { name: "Sure? Email 2 people" }).click();
      await expect(admin.getByText("Emailed 1. Skipped 1: 1 has no email.")).toBeVisible();
      await waitForMail(MEMBER, subject, 20_000, seen);
    });

    await within("a blocked clipboard shows the message to copy by hand", async () => {
      await admin.goto("/admin/statements");
      await admin.evaluate(() => Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.reject(new Error("blocked")) } }));
      const owes = admin.getByRole("region", { name: /Who still owes/ });
      await owes.getByRole("button", { name: "Copy message for Ana Reyes" }).click();
      await expect(owes.getByRole("textbox", { name: "Message for Ana Reyes" })).toHaveValue(/^Hi Ana! /);
    });

    await within("the share sheet: closed does nothing, a failure copies instead, success is noted", async () => {
      const sharer = await admin.context().newPage();
      await sharer.addInitScript(() => {
        const w = window as unknown as { shareMode?: string; shared?: string };
        Object.defineProperty(navigator, "share", {
          configurable: true,
          value: ({ text }: { text: string }) => {
            w.shared = text;
            if (w.shareMode === "closed") return Promise.reject(new DOMException("closed", "AbortError"));
            return w.shareMode === "failed" ? Promise.reject(new Error("failed")) : Promise.resolve();
          },
        });
      });
      await sharer.goto(billPath);
      const jun = sharer.getByRole("listitem").filter({ hasText: "Kuya Jun" }).first();
      const share = jun.getByRole("button", { name: "Share for Kuya Jun" });
      const mode = (value: string) => sharer.evaluate((v) => void Object.assign(window, { shareMode: v }), value);
      await mode("closed");
      await share.click();
      await expect(jun.getByRole("textbox")).toHaveCount(0);
      await expect(jun.getByText(/Message copied /)).toHaveCount(0);
      await mode("failed");
      await share.click();
      await expect(jun.getByRole("button", { name: "Copied for Kuya Jun" })).toBeVisible();
      expect(await sharer.evaluate(() => navigator.clipboard.readText())).toContain("Remind night");
      await mode("ok");
      await share.click();
      await expect(jun.getByText(/Message copied /)).toBeVisible();
      expect(await sharer.evaluate(() => (window as unknown as { shared: string }).shared)).toMatch(/\/s\//);
      await sharer.close();
    });

    await member.goto("/statements");
    await member.getByRole("link", { name: /Remind night/ }).click();
    await member.getByRole("link", { name: /Pay now/ }).first().click();
    const reference = member.getByLabel("Reference number");
    const usingApp = member.getByLabel("Paid using");
    const send = member.getByRole("button", { name: "Send for checking" });

    await within("the second method stays picked through a refused send", async () => {
      await member.getByRole("radio", { name: /Maya/ }).check();
      await expect(member.getByText("Sent to Maya")).toBeVisible();
      await usingApp.selectOption("Maya");
      await reference.fill("AB1");
      await send.click();
      await expect(reference).toHaveAttribute("aria-invalid", "true");
      await expect(member.getByRole("radio", { name: /Maya/ })).toBeChecked();
      await expect(usingApp).toHaveValue("Maya");
      await reference.fill("MAYA 1234 5678");
      await send.click();
      await expect(member).toHaveURL(/\/payments$/);
    });

    await admin.goto("/admin/payments");
    await expect(admin.getByText("Look in your").locator("..")).toContainText("Maya");
    await admin.getByText(/Couldn.t find it\? Decline/).click();
    await admin.getByLabel("Reason (the member sees this)").fill("Not in my Maya");
    await admin.getByRole("button", { name: "Decline payment" }).click();
    await admin.getByRole("button", { name: "Sure? Decline" }).click();
    await expect(admin.getByText("Waiting for you (0)")).toBeVisible();

    await within("a declined report is resubmitted", async () => {
      await member.goto("/statements");
      await member.getByRole("link", { name: /Remind night/ }).click();
      await expect(member.getByText("Your ₱300.00 report was declined: Not in my Maya.")).toBeVisible();
      await member.getByRole("link", { name: "Resubmit payment" }).click();
      await member.getByRole("radio", { name: /Maya/ }).check();
      await reference.fill("MAYA 1234 5678");
      await send.click();
      await expect(member).toHaveURL(/\/payments$/);
    });

    await admin.goto("/admin/payments");
    await admin.getByRole("button", { name: /Money arrived: approve/ }).click();
    await admin.getByRole("button", { name: /Sure\? Mark paid/ }).click();
    await expect(admin.getByText("Waiting for you (0)")).toBeVisible();

    await within("the member opens and prints the acknowledgment", async () => {
      await member.goto("/statements");
      await member.getByRole("link", { name: /Remind night/ }).click();
      await member.getByRole("link", { name: /Payment acknowledgment/ }).click();
      await expect(member.getByRole("heading", { level: 1, name: "Payment acknowledgment" })).toBeVisible();
      await expect(member.getByText(/not an official bank receipt or tax document/)).toBeVisible();
      await expect(member.locator("dl")).toContainText("Maya");
      await member.emulateMedia({ media: "print" });
      await expect(member.locator(".dock")).toHaveCSS("display", "none");
      await expect(member.getByRole("button", { name: /Print/ })).toBeHidden();
      await member.emulateMedia({ media: "screen" });
    });

    await within("a guest opens the acknowledgment of a payment the admin recorded", async () => {
      await admin.goto(billPath);
      await row("Kuya Jun").locator("summary").filter({ hasText: "Mark as paid" }).click();
      await row("Kuya Jun").getByRole("button", { name: /I received ₱300\.00/ }).click();
      await expect(row("Kuya Jun").getByText("Paid", { exact: true })).toBeVisible();
      await admin.getByRole("button", { name: "Copy link for Kuya Jun" }).click();
      const guest = await newPage(browser, violations);
      await guest.goto(await admin.evaluate(() => navigator.clipboard.readText()));
      await guest.getByRole("link", { name: /Payment acknowledgment/ }).click();
      await expect(guest.getByRole("heading", { level: 1, name: "Payment acknowledgment" })).toBeVisible();
      await expect(guest.locator("dl")).toContainText("Not specified");
      await expect(guest.getByText("Turn off headers and footers so your private link isn't printed.")).toBeVisible();
      await guest.emulateMedia({ media: "print" });
      await expect(guest.getByRole("link", { name: "Privacy policy" })).toBeHidden();
      await guest.context().close();
    });
  });

  await test.step("the admin's email log shows what was sent", async () => {
    await admin.goto("/admin/notifications");
    await expect(admin.getByText(/Payment approved/).first()).toBeVisible();
    // The totals tile for failed messages reads 0 (every message was accepted by the SMTP sink).
    await expect(admin.locator("dl > div").filter({ hasText: "Failed" }).locator("dd")).toHaveText("0");
  });

  const FRIEND = "ben@e2e.test";
  // The card for the friend, wherever they are on the page (the plan list inside it has rows too, hence first()).
  const friendCard = () => admin.getByRole("listitem").filter({ hasText: /Ben Cruz|Former member/ }).first();

  await test.step("a friend added without a plan can be put in one afterwards", async () => {
    await admin.goto("/admin/members");
    const addMember = admin.getByRole("region", { name: "Add a friend" });
    await addMember.getByLabel("Name").fill("Ben Cruz");
    await addMember.getByLabel("Email").fill(FRIEND);
    await addMember.getByLabel("Plan").selectOption({ label: "No plan yet" });
    await addMember.getByRole("button", { name: "Add and send invite" }).click();
    await expect(admin.getByText(`Invitation emailed to ${FRIEND}.`)).toBeVisible();

    await friendCard().getByText("Add to a plan").click();
    await friendCard().getByRole("button", { name: "Add Ben Cruz to Spotify" }).click();
    await expect(friendCard().getByText("In this plan")).toBeVisible();
  });

  await test.step("a late penalty is set on the plan, builds up through the daily run, and the admin can waive it", async () => {
    // Set the rule on the plan form: ₱10 for every 2 days late. The sentence under it says what will happen.
    await admin.goto("/admin/subscriptions");
    const spotify = admin.getByRole("region", { name: "Spotify" });
    await spotify.getByLabel("Penalty (₱)").fill("10");
    await spotify.getByLabel("Charged every (days late)").fill("2");
    await expect(spotify.getByText(/₱10\.00 every 2 days late/)).toBeVisible();
    await spotify.getByRole("button", { name: "Save changes" }).click();
    await expect(spotify.getByText(/^Saved\./)).toBeVisible();

    // The friend gets this month's statement, which is then 10 days late (the app has no back-dating).
    startBillingThisMonth(FRIEND);
    await admin.goto("/admin/statements");
    await admin.getByRole("button", { name: "Generate missing statements" }).click();
    await expect(admin.getByText(/Created 1 statement/)).toBeVisible();
    makeStatementLate(FRIEND, 10);

    // The daily run works out the penalty: 10 days late at ₱10 per 2 days is ₱50.
    await admin.getByRole("button", { name: "Run it now" }).click();
    await expect(admin.getByText(/Done\./)).toBeVisible();
    await admin.reload();
    const fees = admin.getByRole("region", { name: /Late fees building up/ });
    // (Moving the penalty's start back for the test also makes Ana's own late-paid statement count, so aim at Ben's row.)
    const bensFee = fees.getByRole("listitem").filter({ hasText: "Ben Cruz" });
    await expect(bensFee.getByText("₱50.00")).toBeVisible();

    // Waiving takes two presses, and that fee is gone for good.
    await bensFee.getByRole("button", { name: /^Waive/ }).click();
    await bensFee.getByRole("button", { name: /Sure\? Waive it/ }).click();
    await expect(fees.getByText("Ben Cruz", { exact: true })).toHaveCount(0);
  });

  await test.step("when a friend leaves and asks, their personal data can be removed", async () => {
    await admin.goto("/admin/members");
    // Removal is only offered for someone who has been deactivated.
    await expect(friendCard().getByText("Remove personal data")).toHaveCount(0);
    await friendCard().getByRole("button", { name: /^Deactivate/ }).click();
    await friendCard().getByRole("button", { name: /Sure\? Deactivate/ }).click();
    await expect(friendCard().getByText("Deactivated")).toBeVisible();

    await friendCard().getByText("Remove personal data").first().click();
    await friendCard().getByRole("button", { name: /^Remove personal data/ }).click();
    await friendCard().getByRole("button", { name: /Sure\? Remove their data/ }).click();
    await expect(friendCard().getByText(/Personal data removed/)).toBeVisible();
    await expect(friendCard().getByText("Former member").first()).toBeVisible();
    await expect(admin.getByText(FRIEND)).toHaveCount(0);
  });

  await test.step("an address that doesn't exist, or isn't theirs, gets the friendly 404 with a real 404 status", async () => {
    const heading = (page: Page) => page.getByRole("heading", { name: "That slice went missing" });

    // A member: a missing statement, and an admin page they may not see, look the same, inside the app (menu still there).
    // (Signed-in pages stream behind the loading screen, so a missing statement is shown with the 404 page but a 200
    // status; that is harmless behind sign-in. The admin check runs in the layout above it, so that one is a real 404.)
    await member.goto("/statements/not-a-real-statement");
    await expect(heading(member)).toBeVisible();
    await expect(member.getByRole("button", { name: "Account menu" })).toBeVisible();
    const adminOnly = await member.goto("/admin/dashboard");
    expect(adminOnly?.status()).toBe(404);
    await expect(heading(member)).toBeVisible();
    // An admin: same for a page that isn't there.
    await admin.goto("/admin/not-a-page");
    await expect(heading(admin)).toBeVisible();
    await expect(admin.getByRole("button", { name: "Account menu" })).toBeVisible();

    // Someone signed out: a full page, and "Take me home" leads on to sign-in.
    const stranger = await newPage(browser, violations);
    const lost = await stranger.goto("/no-such-page");
    expect(lost?.status()).toBe(404);
    await expect(heading(stranger)).toBeVisible();
    await stranger.getByRole("link", { name: "Take me home" }).click();
    await expect(stranger).toHaveURL(/\/login/);
    await stranger.context().close();

    // The member's full-page 404 above has no menu: "Take me home" is the way back, and it lands on their own home.
    await member.getByRole("link", { name: "Take me home" }).click();
    await expect(member).toHaveURL(/\/dashboard$/);
  });

  await test.step("the guide adapts to who is reading, and the welcome card goes away once dismissed", async () => {
    // A member: how to pay and report, nothing about running the group; reachable from the account menu.
    await member.goto("/dashboard");
    await expect(member.getByRole("region", { name: "Welcome" })).toBeVisible();
    await member.getByRole("button", { name: "Account menu" }).click();
    await member.getByRole("menuitem", { name: "How it works" }).click();
    await expect(member).toHaveURL(/\/guide$/);
    await expect(member.getByRole("heading", { level: 1, name: "How ambagan works" })).toBeVisible();
    await expect(member.getByRole("heading", { name: "Paying" })).toBeVisible();
    await expect(member.getByRole("heading", { name: "Set up in three steps" })).toHaveCount(0);

    // An admin: setup and the monthly routine first, then what friends see.
    await admin.goto("/guide");
    await expect(admin.getByRole("heading", { name: "Set up in three steps" })).toBeVisible();
    await expect(admin.getByRole("heading", { name: "What your friends see" })).toBeVisible();

    // Dismissing the welcome card sticks across a reload.
    await member.goto("/dashboard");
    await member.getByRole("button", { name: "Dismiss welcome" }).click();
    await expect(member.getByRole("region", { name: "Welcome" })).toBeHidden();
    await member.reload();
    await expect(member.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(member.getByRole("region", { name: "Welcome" })).toHaveCount(0);

    // Signed out, the guide is not available: it leads to sign-in.
    const stranger = await newPage(browser, violations);
    await stranger.goto("/guide");
    await expect(stranger).toHaveURL(/\/login/);
    await stranger.context().close();
  });

  await test.step("the privacy policy is public, reachable from sign-in, and names who to contact", async () => {
    const stranger = await newPage(browser, violations);
    await stranger.goto("/login");
    await stranger.getByRole("link", { name: "Privacy policy" }).click();
    await expect(stranger).toHaveURL(/\/privacy$/);
    await expect(stranger.getByRole("heading", { level: 1, name: "Privacy policy" })).toBeVisible();
    await expect(stranger.getByRole("heading", { name: "Your rights" })).toBeVisible();
    await expect(stranger.getByText(/Republic Act No\. 10173/)).toBeVisible();
    await expect(stranger.getByRole("link", { name: "ambagan.privacy@thekovie.com" }).first()).toBeVisible();
    await stranger.context().close();
  });

  await test.step("signing out from the account menu ends the session", async () => {
    await member.goto("/statements");
    statementPath = (await member.locator('a[href^="/statements/"]').first().getAttribute("href")) ?? "";
    expect(statementPath).toMatch(/^\/statements\/.+/);
    await member.getByRole("button", { name: "Account menu" }).click();
    await member.getByRole("menuitem", { name: "Sign out" }).click();
    await expect(member).toHaveURL(/\/login/);
  });

  await test.step("a signed-out visit to a statement returns there after signing in, and a wrong code is refused", async () => {
    const destination = statementPath;
    await member.goto(destination);
    await expect(member).toHaveURL(/\/login\?next=/);
    const mail = await requestCode(member, MEMBER, member.url());
    const right = codeIn(mail);
    await member.getByLabel("Code").fill(right === "000000" ? "111111" : "000000");
    await expect(member.getByText(/That code didn.t work/)).toBeVisible();
    await member.getByLabel("Code").fill(right);
    await expect(member).toHaveURL(new RegExp(`${destination}$`));
    await expect(member.getByRole("heading", { level: 1 })).toBeVisible();
  });

  await test.step("the link in the same email still signs in, and a hostile destination lands on the role home", async () => {
    const stranger = await newPage(browser, violations);
    const mail = await requestCode(stranger, ADMIN, "/login?next=//evil.example/x");
    await stranger.goto(linkIn(mail, `${BASE_URL}/api/auth/callback/`));
    await expect(stranger).toHaveURL(/\/admin\/dashboard$/);
    await stranger.context().close();
  });

  expect(violations, "the CSP blocked something").toEqual([]);
});

/** Made-up names, in the text Salo copies. */
const salo = (title: string, lines: string[], footer: string) => [`${title} · Thu, Dec 17`, "", ...lines, "", footer, "Made with Salo"].join("\n");
const FINISHED_BILL = salo(
  "Agave",
  ["Ana  ₱538.72 + ₱48.10 service = ₱586.82", "Tito Boy  ₱538.70 + ₱48.09 service = ₱586.79", "Mira  ₱586.82", "Nico  ₱100.00"],
  "Total ₱1,860.43",
);
const UNFINISHED_BILL = salo("Bodega", ["Ana  ₱300.00 so far", "Tito Boy  no prices yet"], "Total not final: 1 dish no price");

// Runs after the journey above: Ana Reyes and Tito Boy are already on the list, and a payment method is on.
test("the admin pastes a bill, confirms who is who, and creates the ambag from it", async ({ browser }) => {
  const violations: string[] = [];
  const admin = await newPage(browser, violations);
  await signIn(admin, ADMIN);
  const review = admin.getByRole("group", { name: "Check the pasted bill" });
  // By the row's own line: every row's select lists all the names.
  const row = (name: string) => review.getByRole("listitem").filter({ has: admin.locator("p", { hasText: new RegExp(`: ${name}(\\s|$)`) }) });
  const filled = admin.getByText("Filled in from the pasted text. Check each step before you create.");
  const create = admin.getByRole("button", { name: "Create ambag" });
  const next = admin.getByRole("button", { name: "Next" });

  async function paste(text: string) {
    await admin.goto("/admin/ambag/new");
    await admin.getByRole("button", { name: /^Paste a bill/ }).click();
    await admin.getByLabel("Bill text").fill(text);
    await admin.getByRole("button", { name: "Read it" }).click();
    await expect(review).toBeVisible();
  }

  await within("only unclear names are open, and nothing is filled until they are all chosen", async () => {
    await paste(FINISHED_BILL);
    await expect(review.getByRole("heading", { name: "Agave · Dec 17" })).toBeFocused();
    await expect(review.getByRole("button", { name: "Change who Tito Boy is" })).toBeVisible();
    await expect(review.getByText("Shares add up to the total, ₱1,860.43")).toBeVisible();
    await expect(review.getByRole("button", { name: "Fill in the ambag" })).toBeDisabled();
    await expect(review.getByText("Choose who Ana is first.")).toBeVisible();
    await row("Ana").getByRole("button", { name: /^Yes/ }).click();
    await expect(row("Ana").getByLabel(/^Who is this/)).toBeFocused();
    await expect(row("Ana").getByRole("checkbox", { name: "Remember “Ana” for next time" })).toBeChecked();
    await row("Mira").getByLabel(/^Who is this/).selectOption({ label: "Add as a new guest" });
    await row("Nico").getByLabel(/^Who is this/).selectOption({ label: "Add as a new guest" });
    await expect(review.getByText("You're not in this bill, so your share is ₱0.")).toBeVisible();
  });

  await within("a guest that can't be added leaves the review usable, and pressing again adds only the rest", async () => {
    let calls = 0;
    await admin.route("**/admin/ambag/new", async (route) => {
      if (route.request().method() === "POST" && (calls += 1) === 2) return route.abort();
      return route.continue();
    });
    await review.getByRole("button", { name: "Fill in the ambag" }).click();
    await expect(row("Nico").getByRole("alert")).toHaveText(/Something went wrong/);
    await expect(row("Nico").getByLabel(/^Who is this/)).toBeFocused();
    await expect(row("Mira").getByLabel(/^Who is this/).locator("option:checked")).toHaveText("Mira");
    await expect(admin.getByLabel("Name it so friends recognise it")).toHaveValue("");
    await admin.unroute("**/admin/ambag/new");
    await review.getByRole("button", { name: "Fill in the ambag" }).click();
    await expect(filled).toBeFocused();
  });

  await within("the filled form keeps the amounts as written and creates them", async () => {
    await expect(admin.getByLabel("Name it so friends recognise it")).toHaveValue("Agave · Dec 17");
    await expect(admin.getByLabel("Total you paid (₱)")).toHaveValue("1860.43");
    await admin.getByRole("button", { name: "Look again" }).click();
    await expect(review.getByRole("heading", { name: "Agave · Dec 17" })).toBeFocused();
    await expect(review.getByText("Filling in replaces the name, total and split you’ve already put in.")).toBeVisible();
    await next.click();
    await expect(admin.getByRole("checkbox", { name: /Mira/ })).toHaveCount(1);
    await next.click();
    await expect(admin.getByLabel("Amount for Ana Reyes in pesos")).toHaveValue("586.82");
    await create.click();
    await expect(admin.getByRole("heading", { level: 1, name: "Agave · Dec 17" })).toBeVisible();
    const share = (name: string) => admin.getByRole("listitem").filter({ hasText: name }).first();
    for (const [name, amount] of [["Ana Reyes", "₱586.82"], ["Tito Boy", "₱586.79"], ["Mira", "₱586.82"], ["Nico", "₱100.00"]]) {
      await expect(share(name)).toContainText(amount);
    }
  });
  const billPath = new URL(admin.url()).pathname;

  await within("pasting it again warns about the repeat and knows the remembered name", async () => {
    await paste(FINISHED_BILL);
    await expect(review.getByText(/You may already have this one: Agave · Dec 17, ₱1,860\.43/)).toBeVisible();
    await expect(row("Ana").getByRole("button", { name: "Change who Ana is" })).toBeVisible();
    await expect(row("Ana")).toContainText("Ana → Ana Reyes");
    const [other] = await Promise.all([
      admin.context().waitForEvent("page", { timeout: DEADLINE_MS }),
      review.getByRole("link", { name: /^Open it/ }).click(),
    ]);
    await expect(other).toHaveURL(new RegExp(`${billPath}$`));
    await other.close();
  });

  await within("an unfinished bill keeps Create off until it has a total, amounts and the tick", async () => {
    await paste(UNFINISHED_BILL);
    await expect(review.getByText("This bill isn’t finished:")).toBeVisible();
    await review.getByRole("button", { name: "Fill in the ambag" }).click();
    await expect(filled).toBeFocused();
    await expect(admin.getByLabel("Total you paid (₱)")).toHaveValue("");
    await admin.getByLabel("Total you paid (₱)").fill("500");
    await next.click();
    await next.click();
    await expect(admin.getByText("Enter the amount for Tito Boy.").first()).toBeVisible();
    await admin.getByLabel("Amount for Tito Boy in pesos").fill("200");
    await expect(admin.getByText("Balanced: ₱500.00 split between 2").first()).toBeVisible();
    await expect(create).toBeDisabled();
    await admin.getByRole("checkbox", { name: "I've checked these against the final bill" }).check();
    await expect(create).toBeEnabled();
  });

  await within("editing has no paste panel", async () => {
    await admin.goto(`${billPath}/edit`);
    await expect(admin.getByRole("heading", { name: "What was it for?" })).toBeVisible();
    await expect(admin.getByRole("button", { name: /^Paste a bill/ })).toHaveCount(0);
  });

  expect(violations, "the CSP blocked something").toEqual([]);
});
