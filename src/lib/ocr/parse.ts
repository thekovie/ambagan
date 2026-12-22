/**
 * Turns raw OCR text from a Philippine e-wallet/bank receipt into candidate payment fields.
 *
 * Principles:
 * - Fail safe. A field is either found with a stated confidence or left empty; nothing is guessed.
 *   Several competing amounts yield no amount, a missing reference stays missing.
 * - Receipts from an unrecognised app never get "high" or "medium" confidence: numbers on a grocery
 *   receipt are not a payment.
 * - OCR confusions (O for 0, l/I for 1) are repaired only in amounts, dates and references whose format is known to be
 *   digits, and a repair lowers confidence to "medium" so the member is nudged to check.
 * - The output only pre-fills a form the member reviews; it never approves or submits anything.
 */

import { parsePesosToMinor } from "@/lib/money";
import { normalizeReference } from "@/lib/reference";
import { detectProvider, type ProviderRule } from "./providers";

export type Confidence = "high" | "medium" | "low" | "none";

export interface Field<T> {
  value: T | null;
  confidence: Confidence;
}

export type Provider = ProviderRule["code"] | "UNKNOWN";

export interface ParsedReceipt {
  provider: Provider;
  /** The app that produced the receipt is the app the money was sent from. */
  sendingApp: string | null;
  amountMinor: Field<number>;
  reference: Field<string>;
  transactionDate: Field<Date>;
  /** Free text as printed (often masked), for the member to eyeball. */
  recipient: string | null;
  warnings: string[];
  /** True when the member must look closely: a key field is missing or low confidence. */
  needsReview: boolean;
}

export const REFERENCE_NOT_READ = "Couldn't read the reference number.";
const MAX_TEXT = 20_000;
const none = <T>(): Field<T> => ({ value: null, confidence: "none" });

// ---- numeric repair -------------------------------------------------------------------------

/** Repairs letter look-alikes in a token that is meant to be digits. Returns whether it changed. */
export function repairDigits(token: string): { text: string; repaired: boolean } {
  const text = token.replace(/[Oo]/g, "0").replace(/[lI]/g, "1");
  return { text, repaired: text !== token };
}

// ---- amount ---------------------------------------------------------------------------------

// A money token: optional currency marker, then digits (with OCR look-alikes) and optional decimals.
export const MONEY = /(₱|PHP|Php|php|P)?\s?(\d[\dOolI,]*(?:\.[\dOolI]{1,2})?)/g;

export interface Money {
  minor: number;
  repaired: boolean;
  hasMarkerOrDecimals: boolean;
}

export function readMoney(token: string, marker: string | undefined): Money | null {
  const { text, repaired } = repairDigits(token);
  const minor = parsePesosToMinor(text);
  if (minor === null) return null;
  return { minor, repaired, hasMarkerOrDecimals: Boolean(marker) || text.includes(".") };
}

/** All money-looking values in a piece of text (currency marker or a decimal part required). */
function moneyIn(text: string): Money[] {
  const found: Money[] = [];
  for (const match of text.matchAll(MONEY)) {
    const money = readMoney(match[2], match[1]);
    if (money?.hasMarkerOrDecimals) found.push(money);
  }
  return found;
}

export const TRANSFER_NOT_DONE = "This receipt looks like a failed or pending transfer. Check that the money left your account before you report it.";

type Role = "deducted" | "fee" | "sent" | "total" | "amount" | "balance" | "extra";

const EXTRA = "(?:discount|cash\\s?back|rebate|voucher|promo|reward)s?";

const FEE = "(?:(?:service|transfer|transaction|convenience|processing|bank|instapay|pesonet)\\s+)*(?:fees?|charges?)(?:\\s+amount)?";

/** Longest first at any position: "Total Amount Sent" is a sent amount, "Total amount deducted" is not. */
const ROLES: [Role, string][] = [
  ["balance", "balance"],
  ["extra", `${EXTRA}(?:\\s+amount)?`],
  ["deducted", "(?:total\\s+)?(?:amount\\s+)?(?:deducted|debited|charged)"],
  ["sent", "(?:total\\s+)?amount\\s+(?:sent|paid)|you(?:['’]ve)?\\s+sent|transfer(?:red)?\\s+amount|send\\s+amount"],
  ["fee", "(?:fees?|charges?)(?:\\s+amount)?"],
  ["total", "total(?:\\s+amount)?"],
  ["amount", "amount"],
];
const ROLE_LABELS = new RegExp(ROLES.map(([, label]) => `\\b(${label})\\b`).join("|"), "gi");
const FIGURE = "(?:₱|PHP|Php|php|P)?\\s?\\d[\\dOolI,]*(?:\\.[\\dOolI]{1,2})?";
const BARE_MONEY = new RegExp(`^${FIGURE}$`);
/** "Amount (excluding fee)" is about the amount, not the fee. */
const ASIDE = /\([^)]*\)|\b(?:excluding|excl\.?|before|without|less|net of)\s+(?:\w+\s+)?(?:fees?|charges?)\b/gi;

/** What the sender wrote is theirs: numbers in it are never the payment. */
const MEMO = /^(?:message|notes?|memo|remarks?|purpose|description|for)\b\W*(.*)$/i;
/**
 * A whole row of the receipt's own, so the empty memo label above it has no text. Receipts capitalise their labels:
 * "fee 100.00" is a message.
 */
const PRINTED_ROW = new RegExp(`^(?:${FEE}|(?:you(?:['’]ve)?\\s+sent|(?:(?:total|transfer(?:red)?|send|sent|transaction|payment)\\s+)?amount|total)(?:\\s+(?:sent|paid|transferred|debited|deducted))?(?:\\s*\\((?:PHP|₱)\\))?)[\\s:]*(?:${FIGURE})?$`, "i");
const isPrintedRow = (line: string) => /^[A-Z]/.test(line) && PRINTED_ROW.test(line);

const SIGNED_FIGURE = new RegExp(`^[-+]?\\s*${FIGURE}$`);
/** Two figures in a row are a column split from its labels: which is whose can't be told, so all of them count. */
const startsColumn = (lines: string[], i: number) => SIGNED_FIGURE.test(lines[i]) && SIGNED_FIGURE.test(lines[i + 1] ?? "");

function withoutMemo(lines: string[]): string[] {
  const isMessage = (line: string, i: number) => MEMO.exec(lines[i - 1] ?? "")?.[1] === "" && !isPrintedRow(line) && !startsColumn(lines, i);
  return lines.map((line, i) => (MEMO.test(line) || isMessage(line, i) ? "" : line));
}

/** The first amount after each kind of label, up to the next label, or on the line below. */
function amountsByRole(lines: string[]): Partial<Record<Role, Money>> {
  const found: Partial<Record<Role, Money>> = {};
  lines.forEach((printed, i) => {
    const line = printed.replace(ASIDE, " ");
    const labels = [...line.matchAll(ROLE_LABELS)];
    labels.forEach((label, n) => {
      const role = ROLES[label.slice(1).findIndex((group) => group !== undefined)][0];
      if (found[role]) return;
      const after = line.slice(label.index + label[0].length, labels[n + 1]?.index);
      const next = lines[i + 1] ?? "";
      const below = labels.length === 1 && BARE_MONEY.test(next) ? moneyIn(next)[0] : undefined;
      const money = moneyIn(after)[0] ?? below;
      if (money) found[role] = money;
    });
  });
  return found;
}

/** What was sent. A total that includes a fee is only used, minus the fee, when the sent amount isn't printed. */
function labelledAmount(lines: string[]): Field<number> | null {
  const { sent, amount, total, deducted, fee } = amountsByRole(lines);
  const sentIncludesFee = sent && amount && fee && amount.minor + fee.minor === sent.minor;
  const printed = sentIncludesFee ? amount : (sent ?? amount);
  if (printed) return { value: printed.minor, confidence: printed.repaired ? "medium" : "high" };
  const whole = total ?? deducted;
  if (!whole) return null;
  const feeMinor = fee && fee.minor < whole.minor ? fee.minor : 0;
  const unsure = whole.repaired || feeMinor > 0 || whole === deducted;
  return { value: whole.minor - feeMinor, confidence: unsure ? "medium" : "high" };
}

const NOT_SENT = new RegExp(`balance|fee|charge|ref|${EXTRA}`, "i");
/** The label alone: a name ("Coffee Project") or a reference above the main amount must not hide it. */
const NOT_SENT_LABEL = new RegExp(`^(?:(?:(?:available|current|remaining|new|wallet)\\s+)*balance|${FEE}|${EXTRA}(?:\\s+(?:earned|applied|amount))?)[\\s:-]*$`, "i");

function unlabelledAmounts(lines: string[]): Money[] {
  return lines.flatMap((line, i) => {
    const belongsAbove = SIGNED_FIGURE.test(line) && NOT_SENT_LABEL.test(lines[i - 1] ?? "") && !startsColumn(lines, i);
    return NOT_SENT.test(line) || belongsAbove ? [] : moneyIn(line);
  });
}

// ---- reference ------------------------------------------------------------------------------

const REFERENCE_LABEL =
  /^\W{0,2}(?:(?:insta\s?pay|pesonet|gcash|maya|bank|payment)\s+)?(?:ref(?:erence)?(?![a-z])|(?:transaction|trace|confirmation)(?=\s*(?:id\b|n[o0]\b|number|code|ref|#)))\s*\.?\s*(?:ref(?:erence)?\.?\s*)?(?:(?:n[o0]|number|id|code)(?=\d|\b)|#)?\s*[.:#-]*\s*(.*)$/i;
// Never starts inside a hyphenated reference, whose groups can look like a date.
const DATE_START = /(?:^|[^\w-])(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2},?\s+\d{4}|\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*|\d{1,2}-(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*-\d{2,4}|\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{4}-\d{2}-\d{2})(?![\w-])/i;
const PHONE = /^(?:\+?63|0)9\d{9}$/;
const MONEY_ONLY = /^(?:(?:₱|PHP|P)\s?\d[\d,]*(?:\.\d{2})?|\d[\d,]*\.\d{2})$/i;
const GROUP = /^[A-Za-z0-9]+(?:[-_.][A-Za-z0-9]+)*-?$/;
const MIN_REFERENCE = 8;
const MAX_REFERENCE = 64;
/** A wrapped reference fills most of the row before it breaks. */
const WRAPS_AFTER = 16;

const LOOK_ALIKES: Record<string, string> = { O: "0", o: "0", I: "1", l: "1", "|": "1", S: "5", B: "8", Z: "2", G: "6" };

/** `cut` means the text after the reference may belong to it, so the value must not be trusted as complete. */
function referenceGroups(text: string): { text: string; cut: boolean } {
  const value = text.split(DATE_START)[0].trim();
  if (MONEY_ONLY.test(value)) return { text: "", cut: false };
  const groups: string[] = [];
  for (const token of value.split(/\s+/)) {
    if (!GROUP.test(token) || !/\d/.test(token) || (groups.length > 0 && token.length < 2)) {
      return { text: groups.join(""), cut: /\d/.test(token) || /^[A-Z-]+$/.test(token) };
    }
    groups.push(token);
  }
  return { text: groups.join(""), cut: false };
}

interface ReferenceRead extends Field<string> {
  tooLong?: boolean;
}

/** `next` is the line below, joined on only when the value visibly wrapped onto it. */
function readReference(value: string, next: string, provider: ProviderRule | null): ReferenceRead {
  let { text, cut } = referenceGroups(value);
  const tail = next.trim();
  let wrapped = false;
  if (text && /^[A-Za-z0-9-]{2,}$/.test(tail) && /\d/.test(tail) && !PHONE.test(tail) && !DATE_START.test(tail)) {
    if (text.endsWith("-") || (!provider?.referenceDigits && text.length >= WRAPS_AFTER)) {
      text += tail;
      wrapped = true;
    } else {
      cut = true;
    }
  }
  const digits = provider?.referenceDigits;
  let corrected = false;
  if (digits) {
    const fixed = text.replace(/[OoIl|SBZG]/g, (c) => LOOK_ALIKES[c]);
    if (fixed !== text && fixed.length === digits && /^\d+$/.test(fixed)) [text, corrected] = [fixed, true];
  }
  // A trailing hyphen means the rest is on a line we didn't get.
  if (text.length < MIN_REFERENCE || text.endsWith("-") || PHONE.test(text)) return none();
  if (text.length > MAX_REFERENCE) return { ...none<string>(), tooLong: true };
  const offFormat = digits !== undefined && !new RegExp(`^\\d{${digits}}$`).test(text);
  // A complete known format can't have been cut short, whatever is printed around it.
  if (offFormat || (cut && digits === undefined)) return { value: text, confidence: "low" };
  return { value: text, confidence: corrected || wrapped ? "medium" : "high" };
}

export const isReferenceLabel = (line: string): boolean => REFERENCE_LABEL.test(line.trim());

export function findReference(lines: string[], provider: ProviderRule | null): ReferenceRead {
  const found: ReferenceRead[] = [];
  for (let i = 0; i < lines.length; i++) {
    const match = REFERENCE_LABEL.exec(lines[i]);
    if (!match) continue;
    const at = match[1] ? i : i + 1;
    const field = readReference(match[1] || (lines[at] ?? ""), lines[at + 1] ?? "", provider);
    if (field.value || field.tooLong) found.push(field);
  }
  const first = found[0];
  if (!first) return none();
  // Two different labelled numbers (bank reference and InstaPay trace): keep the first, but have it checked.
  const rivals = found.some((f) => f.value && first.value && normalizeReference(f.value) !== normalizeReference(first.value));
  return rivals && first.confidence === "high" ? { ...first, confidence: "medium" } : first;
}

/** For a crop of one row, where the label may have been cut off: the labelled value, else the first line that looks like one. */
export function referenceInRow(lines: string[], provider: ProviderRule | null): Field<string> {
  const labelled = findReference(lines, provider);
  if (labelled.value) return { value: labelled.value, confidence: labelled.confidence };
  for (let i = 0; i < lines.length; i++) {
    const field = readReference(lines[i], lines[i + 1] ?? "", provider);
    if (field.value) return { value: field.value, confidence: field.confidence === "low" ? "low" : "medium" };
  }
  return none();
}

// ---- date -----------------------------------------------------------------------------------

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH_NAME = "(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?";
const TIME = "(\\d{1,2}):(\\d{2})(?::(\\d{2}))?\\s*(am|pm)?";

const MONTH_FIRST = new RegExp(`\\b${MONTH_NAME}\\s+(\\d{1,2}),?\\s+(\\d{4}),?\\s+${TIME}`, "i");
const DAY_FIRST = new RegExp(`\\b(\\d{1,2})\\s+${MONTH_NAME},?\\s+(\\d{4}),?\\s+${TIME}`, "i");
const ISO = new RegExp(`\\b(\\d{4})-(\\d{2})-(\\d{2})[ T]${TIME}`, "i");
const NUMERIC = new RegExp(`\\b(\\d{1,2})/(\\d{1,2})/(\\d{4}),?\\s+${TIME}`, "i");

/** Manila is UTC+8 with no daylight saving. Rejects impossible calendar dates and times. */
function toManila(y: number, mo: number, d: number, h: number, mi: number, s: number, meridiem?: string): Date | null {
  let hour = h;
  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
    const pm = meridiem.toLowerCase() === "pm";
    hour = (hour % 12) + (pm ? 12 : 0);
  }
  if (hour > 23 || mi > 59 || s > 59 || mo < 1 || mo > 12 || d < 1) return null;
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
  return new Date(Date.UTC(y, mo - 1, d, hour - 8, mi, s));
}

/** Repairs O/l look-alikes only where they touch a digit ("1O" -> "10"), and reports whether it did. */
function repairDateText(text: string): { text: string; repaired: boolean } {
  const fixed = text.replace(/(?<=\d)[Oo]|[Oo](?=\d)/g, "0").replace(/(?<=\d)[lI]|[lI](?=\d)/g, "1");
  return { text: fixed, repaired: fixed !== text };
}

export function parseReceiptDate(raw: string): { date: Date; repaired: boolean } | null {
  const { text, repaired } = repairDateText(raw.slice(0, MAX_TEXT));
  const month = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;
  const num = (value: string | undefined) => (value === undefined ? 0 : Number(value));

  let date: Date | null = null;
  let m: RegExpExecArray | null;
  if ((m = MONTH_FIRST.exec(text))) date = toManila(num(m[3]), month(m[1]), num(m[2]), num(m[4]), num(m[5]), num(m[6]), m[7]);
  else if ((m = DAY_FIRST.exec(text))) date = toManila(num(m[3]), month(m[2]), num(m[1]), num(m[4]), num(m[5]), num(m[6]), m[7]);
  else if ((m = ISO.exec(text))) date = toManila(num(m[1]), num(m[2]), num(m[3]), num(m[4]), num(m[5]), num(m[6]), m[7]);
  else if ((m = NUMERIC.exec(text))) {
    const a = num(m[1]);
    const b = num(m[2]);
    // 10/11 could be either order: only read it when it can't be misread.
    if (a === b || a > 12) date = toManila(num(m[3]), b, a, num(m[4]), num(m[5]), num(m[6]), m[7]);
    else if (b > 12) date = toManila(num(m[3]), a, b, num(m[4]), num(m[5]), num(m[6]), m[7]);
  }
  return date ? { date, repaired } : null;
}

// ---- recipient ------------------------------------------------------------------------------

const RECIPIENT_LABEL = /^(?:sent\s+to|recipient(?:\s+name)?|beneficiary|to)\s*:?\s*(.*)$/i;

function findRecipient(lines: string[]): string | null {
  for (let i = 0; i < lines.length; i++) {
    const match = RECIPIENT_LABEL.exec(lines[i]);
    // "to" must be its own word: "Total" is not a recipient label.
    if (!match || (/^to/i.test(lines[i]) && !/^to\s/i.test(lines[i]) && !/^to:/i.test(lines[i]))) continue;
    const value = (match[1] || lines[i + 1] || "").trim();
    if (value) return value.slice(0, 80);
  }
  return null;
}

// ---- assemble -------------------------------------------------------------------------------

const capLow = <T>(field: Field<T>): Field<T> =>
  field.confidence === "high" || field.confidence === "medium" ? { ...field, confidence: "low" } : field;

const FAILED = /\b(?:failed|unsuccessful|declined|did(?: not|n'?t) go through)\b/i;
const PENDING = /\b(?:pending|processing(?!\s*fee)|being processed|in progress)\b/i;

export const linesOf = (rawText: string): string[] =>
  rawText
    .slice(0, MAX_TEXT)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

export function parseReceipt(rawText: string): ParsedReceipt {
  const text = rawText.slice(0, MAX_TEXT);
  const lines = linesOf(text);
  const detected = detectProvider(lines);
  const provider: Provider = detected?.code ?? "UNKNOWN";
  const warnings: string[] = [];

  let amount: Field<number> = none();
  const payment = withoutMemo(lines);
  const labelled = labelledAmount(payment);
  if (labelled) {
    amount = labelled;
  } else {
    const distinct = [...new Set(unlabelledAmounts(payment).map((m) => m.minor))];
    if (distinct.length === 1) amount = { value: distinct[0], confidence: "medium" };
    else if (distinct.length > 1) warnings.push("Several amounts were found and none was clearly the total. Please enter it.");
  }

  const { tooLong, ...found } = findReference(lines, detected);
  let reference: Field<string> = found;
  const parsedDate = parseReceiptDate(text);
  let transactionDate: Field<Date> = parsedDate
    ? { value: parsedDate.date, confidence: parsedDate.repaired ? "medium" : "high" }
    : none();

  if (provider === "UNKNOWN") {
    warnings.unshift("We couldn't recognise this receipt.");
    amount = capLow(amount);
    reference = capLow(reference);
    transactionDate = capLow(transactionDate);
  } else {
    if (amount.value === null && warnings.length === 0) warnings.push("Couldn't read the amount.");
    if (reference.value === null && !tooLong) warnings.push(REFERENCE_NOT_READ);
    if (transactionDate.value === null) warnings.push("Couldn't read the date and time.");
  }
  if (tooLong) warnings.push("The reference number we read is too long to be right. Please enter it.");
  if (FAILED.test(text) || PENDING.test(text)) {
    warnings.unshift(TRANSFER_NOT_DONE);
  }

  const needsReview = [amount, reference, transactionDate].some((f) => f.value === null || f.confidence === "low");
  return {
    provider,
    sendingApp: detected?.app ?? null,
    amountMinor: amount,
    reference,
    transactionDate,
    recipient: findRecipient(lines),
    warnings,
    needsReview,
  };
}
