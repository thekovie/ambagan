import { formatShortDate } from "@/lib/dates";
import { formatMinor, parsePesosToMinor } from "@/lib/money";
import { nameKey } from "@/lib/names";
import { fillBuilder, filledTotal, sumOf, type AmountsMode, type TotalReason } from "./fill";
import { canRemember, type Matchable } from "./match";
import type { ImportBill, ImportPerson } from "./types";

/** What the admin picked for one pasted name; null = not chosen yet. */
export type Choice = { kind: "person"; id: string } | { kind: "guest" } | { kind: "skip" } | null;

/** Who to save this pasted name for as a nickname, or null when there is nothing to remember. A new guest takes the pasted name itself. */
export function nicknameFor(people: ImportPerson[], index: number, choice: Choice, participants: Matchable[]): string | null {
  if (choice?.kind !== "person" || !canRemember(people, index)) return null;
  const chosen = participants.find((p) => p.id === choice.id);
  const key = nameKey(people[index].name);
  return chosen && ![chosen.name, ...(chosen.aliases ?? [])].some((name) => nameKey(name) === key) ? chosen.id : null;
}

/** An ambag that isn't cancelled, for the duplicate warning. */
export interface ExistingAmbag {
  id: string;
  title: string;
  totalMinor: number;
  createdAt: Date;
  /** Every share, the admin's included. */
  amounts: number[];
}

export interface Blocker {
  code: "unchosen" | "twice" | "payments";
  message: string;
  rows: number[];
}

export interface Checks {
  /** Filling in is off while this isn't empty; the first message is the one to show. */
  blockers: Blocker[];
  total: { tone: "ok" | "warning"; message: string } | null;
  beforeCharges: string | null;
  duplicate: { id: string; message: string } | null;
  notInBill: string | null;
  payments: { full: string; remaining: string; note: string | null } | null;
  notes: string[];
}

export interface CheckArgs {
  bill: ImportBill;
  choices: Choice[];
  amounts: AmountsMode | null;
  currentUserId: string;
  existing: ExistingAmbag[];
}

const peso = (minor: number) => formatMinor(minor, "PHP");

/** Who a choice stands for: rows with the same value are one person. New guests of the same name are one person. */
function identity(bill: ImportBill, choice: Choice, i: number): string | null {
  if (choice?.kind === "person") return choice.id;
  return choice?.kind === "guest" ? `guest:${nameKey(bill.people[i].name)}` : null;
}

/** Excludes the admin: full and remaining give the same bill when only their share is paid. */
const othersPaid = ({ bill, choices, currentUserId }: CheckArgs) =>
  bill.people.some((p, i) => {
    const choice = choices[i];
    return (p.paidMinor > 0 || p.balanceMinor !== p.amountMinor) && !(choice?.kind === "person" && choice.id === currentUserId);
  });

/** Whether this person had a dish with someone who stays in, who would then pay their part of it. */
export function sharesDish(bill: ImportBill, choices: Choice[], row: number): boolean {
  const stays = (i: number) => i !== row && choices[i]?.kind !== "skip";
  return (bill.items ?? []).some(({ sharedBy }) => (sharedBy === "all" ? bill.people.some((_, i) => stays(i)) : sharedBy.includes(row) && sharedBy.some(stays)));
}

function blockersOf(args: CheckArgs): Blocker[] {
  const { bill, choices, amounts } = args;
  const keys = bill.people.map((_, i) => identity(bill, choices[i] ?? null, i));
  const unchosen = bill.people.flatMap((p, i) => (choices[i] ? [] : [{ code: "unchosen" as const, message: `Choose who ${p.name} is first.`, rows: [i] }]));
  const twice = keys.flatMap((key, i) =>
    key && keys.filter((k) => k === key).length > 1 ? [{ code: "twice" as const, message: `${bill.people[i].name} is the same person as another row.`, rows: [i] }] : [],
  );
  const payments = othersPaid(args) && !amounts ? [{ code: "payments" as const, message: "Say whether to import full shares or what's left.", rows: [] }] : [];
  return [...unchosen, ...twice, ...payments];
}

const BLANK_TOTAL: Record<TotalReason, string> = {
  unfinished: "The total is left blank because this bill isn't finished.",
  conflict: "The text gives two different totals, so the total is left blank.",
  unread: "We couldn't read the total in the text, so it is left blank.",
  unused: "Some lines weren't used, so the total is left blank.",
  charges: "No total in the text, and it lists a service charge or discount, so the total is left blank.",
  missing: "Some amounts are missing, so the total is left blank.",
  balance: "The text doesn't say what's left for everyone, so the total is left blank.",
};

/** Compares the kept shares with the text's total, or says what happens to the total field. */
function totalCheck(args: CheckArgs, ids: (string | null)[]): Checks["total"] {
  const { bill, choices, amounts, currentUserId } = args;
  if (bill.items) return null;
  const filled = filledTotal({ bill, ids, amounts: amounts ?? "full", currentUserId });
  if (bill.totalMinor === null || filled.reason === "unfinished" || filled.reason === "balance") {
    if (filled.reason) return { tone: "warning", message: BLANK_TOTAL[filled.reason] };
    return { tone: "ok", message: `No total in the text, so we added up the amounts: ${peso(filled.minor!)}` };
  }
  const skipped = bill.people.filter((_, i) => choices[i]?.kind === "skip");
  const difference = sumOf(bill.people.map((p, i) => (choices[i]?.kind === "skip" ? 0 : p.amountMinor))) - bill.totalMinor;
  if (difference === 0) return { tone: "ok", message: `Shares add up to the total, ${peso(bill.totalMinor)}` };
  const leftOut = skipped.length ? ` (left out: ${skipped.map((p) => p.name).join(", ")})` : "";
  return { tone: "warning", message: `${peso(Math.abs(difference))} ${difference > 0 ? "more" : "less"} than the total in the text${leftOut}` };
}

/** The shares only reach the total once a service or discount line is added: they aren't the final amounts. */
function beforeCharges(bill: ImportBill): string | null {
  if (bill.totalMinor === null || bill.items || bill.people.some((p) => p.amountMinor === null)) return null;
  const extra = sumOf(bill.charges.map((c) => (c.kind === "subtotal" ? 0 : c.kind === "discount" ? -(c.amountMinor ?? 0) : c.amountMinor)));
  const shares = sumOf(bill.people.map((p) => p.amountMinor));
  if (extra === 0 || shares === bill.totalMinor || shares + extra !== bill.totalMinor) return null;
  return "These shares look like they are before service or discount. Use the final amounts instead.";
}

const sameSet = (a: number[], b: number[]) => {
  const clean = (list: number[]) => list.filter((v) => v > 0).sort((x, y) => x - y).join();
  return clean(a) !== "" && clean(a) === clean(b);
};

/** A warning only: the same total with the same amounts, or with the same name. */
function duplicateOf(args: CheckArgs, ids: (string | null)[]): Checks["duplicate"] {
  const { bill, amounts, currentUserId, existing } = args;
  const fill = fillBuilder({ bill, ids, amounts: amounts ?? "full", currentUserId });
  const filled = { total: parsePesosToMinor(fill.totalText), amounts: Object.values(fill.rows).map((v) => parsePesosToMinor(v) ?? 0) };
  const shares = bill.people.map((p) => p.amountMinor ?? 0);
  const full = { total: bill.totalMinor ?? sumOf(shares), amounts: shares };
  const title = fill.title && nameKey(fill.title);
  const found = existing.find((ambag) =>
    [full, filled].some((c) => c.total === ambag.totalMinor && (sameSet(c.amounts, ambag.amounts) || title === nameKey(ambag.title))),
  );
  if (!found) return null;
  return { id: found.id, message: `You may already have this one: ${found.title}, ${peso(found.totalMinor)}, made ${formatShortDate(found.createdAt)}.` };
}

/** The wording of the full-or-remaining choice. The admin's own share is never "already paid". */
function paymentChoice(args: CheckArgs): Checks["payments"] {
  const { bill, choices, currentUserId } = args;
  if (!othersPaid(args)) return null;
  const paid = bill.people.filter((p, i) => {
    const choice = choices[i];
    return p.paidMinor > 0 && choice?.kind !== "skip" && !(choice?.kind === "person" && choice.id === currentUserId);
  });
  const list = paid.map((p) => `${p.name} (${peso(p.paidMinor)})`).join(", ");
  return {
    full: list ? `Full shares. Then use Mark as paid for ${list}.` : "Full shares.",
    remaining: `Only what's left. ${peso(sumOf(paid.map((p) => p.paidMinor)))} already paid is left out.`,
    note: bill.source === "salo" ? "Salo doesn't say who was paid. Check that it was you." : null,
  };
}

/** Everything the review shows about a pasted bill, given the choices so far. */
export function checkImport(args: CheckArgs): Checks {
  const { bill, choices, currentUserId } = args;
  // A guest that doesn't exist yet still counts as a row; the placeholder never leaves this function.
  const ids = bill.people.map((_, i) => (choices[i]?.kind === "skip" ? null : (identity(bill, choices[i] ?? null, i) ?? `row:${i}`)));
  const inBill = choices.some((c) => c?.kind === "person" && c.id === currentUserId);
  const allChosen = bill.people.every((_, i) => choices[i]);
  return {
    blockers: blockersOf(args),
    total: totalCheck(args, ids),
    beforeCharges: beforeCharges(bill),
    duplicate: duplicateOf(args, ids),
    notInBill: allChosen && !inBill ? "You're not in this bill, so your share is ₱0." : null,
    payments: paymentChoice(args),
    notes: [
      ...bill.unclearColumns.map((column) => `We didn't understand the column "${column}", so the amounts are left blank.`),
      ...(bill.workedOut ? ["The amounts were worked out from the columns."] : []),
      ...bill.people.filter((p) => p.overpaid).map((p) => `${p.name} paid more than their share.`),
    ],
  };
}
