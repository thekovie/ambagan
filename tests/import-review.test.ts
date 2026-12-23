import { describe, expect, it } from "vitest";
import { billTitle, fillBuilder, type AmountsMode, type Fill } from "@/lib/import/fill";
import { readBill } from "@/lib/import/read-bill";
import { checkImport, nicknameFor, sharesDish, type Choice, type ExistingAmbag } from "@/lib/import/review";
import type { ImportBill } from "@/lib/import/types";
import { buildItemsSplitInput, buildSplitInput, computeSplit, type DraftPerson } from "@/lib/split";
import { MAX_TITLE_LENGTH } from "@/server/bills";
import * as salo from "./helpers/salo-texts";

function read(text: string): ImportBill {
  const result = readBill(text);
  if (!result.ok) throw new Error(result.reason);
  return result.bill;
}
const IDS = ["me", "liza", "jd"];
const fill = (bill: ImportBill, ids: (string | null)[] = IDS, amounts: AmountsMode = "full") => fillBuilder({ bill, ids, amounts, currentUserId: "me" });

/** Runs a filled form through the same checks the builder and server use. */
function outcome(filled: Fill) {
  const people: DraftPerson[] = Object.entries(filled.rows).map(([id, amount]) => ({ id, name: id, shares: "1", percent: "", amount }));
  const draft =
    filled.method === "ITEMS"
      ? buildItemsSplitInput({ people, items: filled.items.map((item, i) => ({ id: `i${i}`, ...item })), extras: [], receiptText: filled.totalText })
      : buildSplitInput({ method: "EXACT", totalText: filled.totalText, people, blankIsMissing: true });
  return "waiting" in draft ? draft : computeSplit(draft.input, "seed");
}

const choose = (...ids: (string | null)[]): Choice[] => ids.map((id) => (id === null ? null : id === "skip" ? { kind: "skip" } : id === "guest" ? { kind: "guest" } : { kind: "person", id }));
const check = (bill: ImportBill, choices: Choice[] = choose(...IDS), over: { amounts?: AmountsMode | null; existing?: ExistingAmbag[] } = {}) =>
  checkImport({ bill, choices, amounts: null, currentUserId: "me", existing: [], ...over });

describe("someone marked paid in a chat list", () => {
  const LIST = "Lunch\nJo: ₱100\nLiza: ₱300\nJD: ₱200 (paid)";

  it.each(["JD: ₱200 (paid)", "JD: ₱200 paid", "JD: 200 - paid na", "JD: ₱200 (bayad na)", "JD: ₱200 (fully paid) ✅", "JD (paid): ₱200", "JD (paid na): ₱200", "JD (bayad na po): ₱200", "JD (fully paid): ₱200", "JD 200 (Paid)"])("reads %s as paid in full", (line) => {
    expect(read(`Liza: ₱300\n${line}`).people[1]).toMatchObject({ name: "JD", amountMinor: 20000, paidMinor: 20000, balanceMinor: 0 });
  });

  it.each(["JD: ₱200 (not paid)", "JD: ₱200 unpaid", "JD: ₱200 (paid by Liza)", "JD: ₱200 (to be paid)", "JD: ₱200"])("doesn't read %s as paid", (line) => {
    expect(read(`Liza: ₱300\n${line}`)).toMatchObject({ hasPayments: false });
  });

  it("asks, then bills everyone in full or leaves the paid share out", () => {
    const bill = read(LIST);
    expect(check(bill)).toMatchObject({ blockers: [{ code: "payments" }], payments: { full: "Full shares. Then use Mark as paid for JD (₱200.00)." } });
    expect(check(bill, undefined, { amounts: "remaining" }).blockers).toEqual([]);
    expect(fill(bill)).toMatchObject({ totalText: "600.00", rows: { me: "100.00", liza: "300.00", jd: "200.00" } });
    expect(fill(bill, IDS, "remaining")).toMatchObject({ totalText: "400.00", rows: { me: "100.00", liza: "300.00" } });
  });

  it("doesn't ask when only the admin's own share is marked paid", () => {
    const bill = read("Jo: ₱100 (paid)\nLiza: ₱300\nJD: ₱200");
    expect(check(bill)).toMatchObject({ blockers: [], payments: null });
    expect(check(bill, choose("liza", "me", "jd")).payments).not.toBeNull();
  });
});

describe("leaving out someone who shared a dish", () => {
  const bill = (sharedBy: number[] | "all") => ({ ...read("Jo: 1\nLiza: 1\nJD: 1"), items: [{ label: "Sisig", sharedBy }] });
  const skipLiza = choose("me", "skip", "jd");

  it("is pointed out only when someone else who stays had it too", () => {
    expect(sharesDish(bill([0, 1]), skipLiza, 1)).toBe(true);
    expect(sharesDish(bill("all"), skipLiza, 1)).toBe(true);
    expect(sharesDish(bill([1]), skipLiza, 1)).toBe(false);
    expect(sharesDish(bill([0, 2]), skipLiza, 1)).toBe(false);
    expect(sharesDish(bill([0, 1]), choose("skip", "skip", "jd"), 1)).toBe(false);
    expect(sharesDish(read("Jo: 1\nLiza: 1"), skipLiza, 1)).toBe(false);
  });
});

describe("filling in", () => {
  it.each([salo.PLAIN, salo.DISCOUNTS_AND_RECORD, salo.PAID, salo.mangled(salo.PLAIN)])("a finished Salo bill adds up to the declared total to the centavo", (text) => {
    const bill = read(text);
    const filled = fill(bill);
    const result = outcome(filled);
    expect(result).toMatchObject({ ok: true, result: { totalMinor: bill.totalMinor } });
    expect(filled).toMatchObject({ title: "Agave · Dec 17", method: "EXACT", items: [] });
  });

  it.each([salo.UNFINISHED, salo.UNSPLIT_SERVICE, salo.UNASSIGNED_ADJUSTMENT, salo.PENDING_CHANGE])("an unfinished bill leaves the total blank and can't be split", (text) => {
    const bill = read(text);
    const filled = fill(bill, IDS.slice(0, bill.people.length));
    expect(filled.totalText).toBe("");
    expect(filled.openPoints).toEqual(bill.openPoints);
    expect(outcome(filled)).toHaveProperty("waiting");
  });

  it("never lets a missing amount count as zero, but takes a typed zero", () => {
    const filled = fill(read("Ana: 100\nLiza: 1.234\nTotal: 100"), ["me", "liza"]);
    expect(filled.rows).toEqual({ me: "100.00", liza: "" });
    expect(outcome(filled)).toEqual({ waiting: "Enter the amount for liza." });
    expect(outcome(fill(read("Ana: 100\nLiza: 0\nTotal: 100"), ["me", "liza"]))).toMatchObject({ ok: true });
  });

  it("keeps the text's total when someone is left out, so it doesn't pass", () => {
    const filled = fill(read(salo.PLAIN), ["me", null, "jd"]);
    expect(filled.totalText).toBe("1760.43");
    expect(outcome(filled)).toMatchObject({ ok: false, issues: [{ code: "EXACT_MISMATCH" }] });
  });

  it("adds up a total only when every kept amount is there and no service or discount line exists", () => {
    expect(fill(read("Ana: 100\nLiza: 50.50"), ["me", "liza"]).totalText).toBe("150.50");
    expect(fill(read("Ana: 100\nLiza: 50\nService: 10"), ["me", "liza"]).totalText).toBe("");
    expect(fill(read("Ana: 100\nLiza: 1.234"), ["me", "liza"]).totalText).toBe("");
    expect(fill(read("Ana: 100\nTotal: 100\nTotal: 90"), ["me"]).totalText).toBe("");
  });

  it("imports only what's left: friends' balances, your own share in full, the total less what was paid", () => {
    const bill = read(salo.PAID);
    expect(fill(bill, IDS, "remaining")).toMatchObject({ rows: { me: "300.00", liza: "150.00" }, totalText: "450.00" });
    expect(fill(bill, IDS, "remaining").rows).not.toHaveProperty("jd");
    expect(outcome(fill(bill, IDS, "remaining"))).toMatchObject({ ok: true });
    expect(fill(read(salo.DISCOUNTS_AND_RECORD), IDS, "remaining")).toMatchObject({ rows: { me: "1025.86", liza: "19.86", jd: "148.28" }, totalText: "1194.00" });
  });

  it("keeps a balance it doesn't know blank and the total with it", () => {
    const filled = fill(read(salo.PAID.replace("₱150.00 left", "balance waits for prices")), IDS, "remaining");
    expect(filled).toMatchObject({ rows: { me: "300.00", liza: "" }, totalText: "" });
  });

  it("fills order-only text as items with blank prices, so nothing can be created yet", () => {
    const filled = fill(read(salo.ORDERS));
    expect(filled).toMatchObject({ method: "ITEMS", totalText: "", rows: { me: "", liza: "", jd: "" } });
    expect(filled.items.map((i) => [i.label, i.priceText, i.assignees])).toEqual([
      ["Sisig ×2", "", ["me"]],
      ["Halo-halo (Less ice) ×1", "", ["liza"]],
      ["Pancit ×1", "", ["liza", "jd"]],
      ["Lumpia ×1", "", []],
      ["Crispy Pata ×1", "", ["me", "liza", "jd"]],
      ["Rice ×3", "", []],
    ]);
    expect(outcome(filled)).toEqual({ waiting: 'Enter the price of "Sisig ×2".' });
  });

  it("leaves the admin out when they aren't in the text, and cuts a long title before its date", () => {
    expect(Object.keys(fill(read("Liza: 1\nJD: 2"), ["liza", "jd"]).rows)).toEqual(["liza", "jd"]);
    const title = billTitle("x".repeat(100), "Dec 17")!;
    expect(title).toHaveLength(MAX_TITLE_LENGTH);
    expect(title.endsWith(" · Dec 17")).toBe(true);
    expect(billTitle(null, "Dec 17")).toBeNull();
  });
});

describe("checks", () => {
  const bill = () => read(salo.PLAIN);

  it("waits for every name, one row per person, and the payments choice", () => {
    expect(check(bill(), choose("me", null, "jd")).blockers).toEqual([{ code: "unchosen", message: "Choose who Liza is first.", rows: [1] }]);
    expect(check(bill(), choose("me", "jd", "jd")).blockers.map((b) => b.rows)).toEqual([[1], [2]]);
    expect(check(read("Ana: 1\nana: 2"), choose("guest", "guest")).blockers.map((b) => b.code)).toEqual(["twice", "twice"]);
    expect(check(read(salo.PAID)).blockers).toEqual([{ code: "payments", message: "Say whether to import full shares or what's left.", rows: [] }]);
    expect(check(read(salo.PAID), choose(...IDS), { amounts: "full" }).blockers).toEqual([]);
  });

  it("compares kept shares with the text's total", () => {
    expect(check(bill()).total).toEqual({ tone: "ok", message: "Shares add up to the total, ₱1,760.43" });
    expect(check(bill(), choose("me", "skip", "jd")).total).toEqual({ tone: "warning", message: "₱586.79 less than the total in the text (left out: Liza)" });
    expect(check(read("Ana: 100\nTotal: 90"), choose("me")).total?.message).toBe("₱10.00 more than the total in the text");
    expect(check(read("Ana: 100"), choose("me")).total?.message).toBe("No total in the text, so we added up the amounts: ₱100.00");
    expect(check(read(salo.UNFINISHED), choose("me", "liza")).total?.message).toBe("The total is left blank because this bill isn't finished.");
  });

  it("says the total stays blank when a balance isn't known", () => {
    const bill = read(salo.PAID.replace("₱150.00 left", "balance waits for prices"));
    expect(check(bill, choose(...IDS), { amounts: "remaining" }).total?.message).toBe("The text doesn't say what's left for everyone, so the total is left blank.");
  });

  it("says when the shares look like they are before service or discount", () => {
    const before = read("Ana: 100\nLiza: 100\nService: 20\nDiscount: 10\nTotal: 210");
    expect(check(before, choose("me", "liza")).beforeCharges).toBe("These shares look like they are before service or discount. Use the final amounts instead.");
    expect(check(bill()).beforeCharges).toBeNull();
  });

  it("says when you aren't in the bill", () => {
    expect(check(bill(), choose("x", "liza", "jd")).notInBill).toBe("You're not in this bill, so your share is ₱0.");
    expect(check(bill()).notInBill).toBeNull();
    expect(check(bill(), choose(null, "liza", "jd")).notInBill).toBeNull();
  });

  it("words the full-or-remaining choice", () => {
    expect(check(read(salo.PAID)).payments).toEqual({
      full: "Full shares. Then use Mark as paid for Liza (₱50.00), JD (₱90.00).",
      remaining: "Only what's left. ₱140.00 already paid is left out.",
      note: "Salo doesn't say who was paid. Check that it was you.",
    });
    expect(check(bill()).payments).toBeNull();
  });

  it("warns about a likely duplicate by amounts or by name, only at the same total", () => {
    const made = new Date("2026-12-18T02:00:00Z");
    const ambag = (over: Partial<ExistingAmbag>): ExistingAmbag => ({ id: "b1", title: "Other", totalMinor: 176043, createdAt: made, amounts: [58682, 58682, 58679], ...over });
    const duplicate = (over: Partial<ExistingAmbag>) => check(bill(), choose("me", "guest", "jd"), { existing: [ambag(over)] }).duplicate;
    expect(duplicate({})).toEqual({ id: "b1", message: "You may already have this one: Other, ₱1,760.43, made Dec 18." });
    expect(duplicate({ title: "agave · dec 17", amounts: [176043] })?.id).toBe("b1");
    expect(duplicate({ amounts: [176043] })).toBeNull();
    expect(duplicate({ totalMinor: 100, title: "Agave · Dec 17" })).toBeNull();
    const left = check(read(salo.PAID), choose(...IDS), { amounts: "remaining", existing: [ambag({ totalMinor: 45000, amounts: [30000, 15000] })] });
    expect(left.duplicate?.id).toBe("b1");
  });
});

describe("nicknameFor", () => {
  const people = read("Lisa: 100\nJD: 100\nHost: 100\nBen: 100\nBen: 100").people;
  const participants = [
    { id: "liza", name: "Liza Ramos" },
    { id: "jd", name: "JD Cruz", aliases: ["jd"] },
    { id: "lisa", name: "Lísa" },
  ];
  const person = (id: string): Choice => ({ kind: "person", id });

  it("saves a different-named person's pasted name", () => {
    expect(nicknameFor(people, 0, person("liza"), participants)).toBe("liza");
  });

  it("has nothing to save for the same name, a nickname already held, a guest, a left-out row or a name that must not be kept", () => {
    expect(nicknameFor(people, 0, person("lisa"), participants)).toBeNull();
    expect(nicknameFor(people, 1, person("jd"), participants)).toBeNull();
    expect(nicknameFor(people, 0, { kind: "guest" }, participants)).toBeNull();
    expect(nicknameFor(people, 0, { kind: "skip" }, participants)).toBeNull();
    expect(nicknameFor(people, 2, person("liza"), participants)).toBeNull();
    expect(nicknameFor(people, 3, person("liza"), participants)).toBeNull();
  });
});
