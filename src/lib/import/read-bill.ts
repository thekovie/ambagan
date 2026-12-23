import { readText } from "./blocks";
import { cutShortPoints, isSaloText, isWaiterTicket, readSalo } from "./salo";
import { readDelimited, readJson, readMarkdown } from "./tables";
import { IMPORT_LIMITS, type ImportBill, type ReadBillDraft } from "./types";

export type ReadFailure = "nothing-found" | "too-long" | "waiter-ticket";

export type ReadResult = { ok: true; bill: ImportBill } | { ok: false; reason: ReadFailure; message: string };

const MESSAGES: Record<ReadFailure, string> = {
  "nothing-found": "We couldn't find any names with amounts. Put one person per line, like Ana: 250.",
  "too-long": "That's too long to read. Keep it to 20,000 characters, 50 people and 60 dishes.",
  "waiter-ticket": "This is an order for the waiter. Copy the KKB summary instead.",
};

const fail = (reason: ReadFailure): ReadResult => ({ ok: false, reason, message: MESSAGES[reason] });

function read(text: string, lines: string[]): ReadBillDraft {
  if (isSaloText(lines)) return readSalo(lines);
  // A table or list that yields nobody falls through to the next reader.
  for (const reader of [() => readMarkdown(lines), () => readJson(text), () => readDelimited(lines)]) {
    const bill = reader();
    if (bill && (bill.people.length > 0 || bill.source === "json")) return bill;
  }
  return readText(lines);
}

/** Reads a pasted bill. Everything happens here, in the browser; the text is only ever treated as text. */
export function readBill(text: string): ReadResult {
  if (text.length > IMPORT_LIMITS.maxChars) return fail("too-long");
  const normal = text.replace(/\r\n?|\u2028|\u2029/g, "\n").replace(/[\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, "");
  const lines = normal.split("\n");
  if (isWaiterTicket(lines)) return fail("waiter-ticket");
  let bill = read(normal, lines);
  if (bill.source !== "salo") bill = { ...bill, openPoints: cutShortPoints(lines) };
  if (bill.people.length === 0) return fail("nothing-found");
  if (bill.people.length > IMPORT_LIMITS.maxPeople || (bill.items?.length ?? 0) > IMPORT_LIMITS.maxItems) return fail("too-long");
  const hasPayments = bill.people.some((p) => p.paidMinor > 0 || p.balanceMinor !== p.amountMinor);
  return { ok: true, bill: { ...bill, hasPayments } };
}
