import { cleanDisplayName, nameKey } from "@/lib/names";
import { findAmounts, MONTH, trimEndOf, type Token } from "./amounts";
import { IMPORT_LIMITS, type ImportCharge, type ImportPerson, type ReadBillDraft } from "./types";

/** Longer lines are paragraphs, never a person's line. */
const MAX_LINE = 500;
const DATE = new RegExp(`\\b${MONTH}\\.? (?:[12]\\d|3[01]|0?[1-9])\\b|\\b\\d{1,2} ${MONTH}\\b|^\\d{1,2}/\\d{1,2}\\b`, "i");
const WEEKDAY = /^(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(?:day|sday|nesday|rsday|urday)?\.?,? /i;

/** Name, separator, digit (or "no prices yet"): someone's line, even when the amount can't be read. */
const SHAPED = /^(.{1,60}?)(?:(?: ?[:=] ?| [-–—] ?|[-–—] )\(?(?:(?:₱|php|p) ?)?\d|:? no prices yet$)/i;
const PHONE = /(?:\+63|\b0)(?:[ -]?\d){8,}|\b\d{10,}\b/g;
const TIME = /\b\d{1,2}(?::\d\d(?: ?[ap]\.?m\b\.?)?| ?[ap]\.?m\b\.?)/gi;
/** Numbers in a line that can't be money: dates, years, ordinals. */
const DATES = new RegExp(`${DATE.source.replace("|^", "|\\b")}|\\b20\\d\\d\\b|\\b\\d+(?:st|nd|rd|th)\\b`, "gi");
/** "Liza: TBD": a person still waiting for a figure. */
const PENDING = /^(.{1,60}?)(?: ?[:=]| [-–—]) ?(?:₱ ?)?(?:\?+|-+|tbd|tba|n\/a|(?<=₱))$/i;
/** "₱200 (paid)", but not "(not paid)" or "(paid by Liza)". */
const PAID = "(?:(?:already|fully) )?(?:paid|bayad)(?: (?:already|in full|na|po)){0,2}";
export const PAID_AFTER = new RegExp(`^[ ,;–—-]*\\(?${PAID}\\)?[ .!✅✔️]*$`, "iu");
export const PAID_NAME = new RegExp(` ?\\(${PAID}\\)$`, "i");
const DATE_LABEL = /^(?:date|due|due date|deadline|time|pay by)$/i;

export const dropWeekday = (date: string) => date.replace(WEEKDAY, "");

/** A person as the text names them; Salo marks a second person of the same name "(2)" and a removed one "(left)". */
export function person(raw: string, amountMinor: number | null, over: Partial<ImportPerson> = {}): ImportPerson {
  const name = cleanDisplayName(raw).slice(0, IMPORT_LIMITS.maxName);
  const matchName = name.replace(/(?: \((?:left|\d{1,2})\)){1,2}$/i, "") || name;
  return { name, matchName, amountMinor, paidMinor: 0, balanceMinor: amountMinor, ...over };
}

/** Whether a label names the total, a subtotal or a bill-wide charge rather than a person. */
export function labelKind(name: string): "total" | ImportCharge["kind"] | null {
  const key = nameKey(name.replace(/\([^()]*\)/g, "")).replace(/[^a-z ]/g, "").trim();
  if (/^(?:kabuuan|all in all|overall|grand total|total|total amount|total bill|bill total|overall total|total due|total amount due|amount due)$/.test(key)) return "total";
  // "Total per person" and the like are about the bill too, but aren't its total.
  if (/^total\b|\bsub ?total\b/.test(key)) return "subtotal";
  if (/\bdiscount\b|^(?:less|minus)$/.test(key)) return "discount";
  return /\b(?:service|vat|tax|tip|delivery)\b/.test(key) ? "charge" : null;
}

export function titleParts(line: string): { title: string; date: string | null } {
  const text = trimEndOf(cleanDisplayName(line), ": ");
  const at = Math.max(...[" · ", " — ", " – ", " - "].map((separator) => text.lastIndexOf(separator)));
  const right = at < 0 ? "" : text.slice(at + 3).trim();
  return DATE.test(right) ? { title: text.slice(0, at).trim(), date: dropWeekday(right) } : { title: text, date: null };
}

/** Bullets, numbering, bold marks and chat timestamps or sender names are not part of a line. */
export function bare(raw: string): string {
  const line = raw.replace(/\s+/g, " ").replace(/\*|__/g, "").trim();
  const stamped = line.replace(/^\[[^\]]{0,40}\] ?|^\d{1,2}:\d\d(?: ?[ap]\.?m\.?)?,? (?:- )?/i, "");
  // After a timestamp the first "Someone:" is the sender; without one, only when another "Name:" follows it.
  const sender = stamped === line ? /^[^:₱\d]{1,40}: (?=[^\d₱:=]{1,40}[:=])/ : /^[^:₱\d]{1,40}: (?=[^\d₱:=]{1,40}(?:[:=]| [-–—] | ?₱| \d))/;
  const unsent = stamped.replace(sender, (found) => (labelKind(found) ? found : ""));
  return unsent.replace(/^(?:[-•‣◦+#]+|\d{1,2}[.)]) /, "");
}

export interface LineReading {
  kind: "person" | "total" | ImportCharge["kind"] | "unused" | "text";
  /** The label or name before the amount. */
  name: string;
  token: Token | null;
  line: string;
  /** Marked as paid in full. */
  paid?: boolean;
}

/** "a + b = c" counts the last amount; two amounts with no "=" can't be told apart, so neither counts. */
function chosenAmount(line: string, tokens: Token[]): Token {
  const equals = line.lastIndexOf("=");
  const after = equals < 0 ? undefined : tokens.find((t) => t.start > equals);
  const chosen = after ?? tokens[0];
  const between = after ? line.slice(equals + 1, after.start) : "";
  // Any other number after it (or a big one before it, as in "Ana 500 - 300") makes it a guess.
  const rest = line.slice(chosen.end).replace(/\((?:incl[^()₱]*|\d{1,2}\/\d{1,2} share)\)/i, "");
  // "300?" is a question, "+ tip" has no figure, and "Ana, Liza: 300 each" is not one person's 300.
  const open = /^ ?[+?]/.test(rest) || (/\beach\b/i.test(rest) && /[,&/]| and /.test(line.slice(0, tokens[0].start)));
  const unsure = open || (!after && tokens.length > 1) || /\d/.test(rest + between) || /(?<![\p{L}\d])\d{3}/u.test(line.slice(0, tokens[0].start));
  return unsure ? { ...chosen, minor: null, size: null } : chosen;
}

const unreadToken = (at: number): Token => ({ start: at, end: at, minor: null, size: null, marked: true });

export const isName = (name: string, maxChars = 40, maxWords = 5) => /\p{L}/u.test(name) && name.length <= maxChars && name.split(" ").length <= maxWords;

/** A line with no readable amount: someone's line, a line to point out, or plain text. */
function unreadLine(line: string): LineReading {
  const plain = (kind: LineReading["kind"]): LineReading => ({ kind, name: "", token: null, line });
  const pending = PENDING.exec(line);
  const shaped = pending ?? SHAPED.exec(line);
  const numbers = line.replace(PHONE, "").replace(TIME, "");
  if (shaped) {
    const name = trimEndOf(shaped[1], " :=-–—−(");
    if (DATE_LABEL.test(name) || !(pending || /\d/.test(numbers) || /no prices yet$/i.test(line))) return plain("text");
    const label = labelKind(name);
    const token = unreadToken(line.length);
    if (label) return { kind: label, name, token, line };
    return isName(name) ? { kind: "person", name, token, line } : plain("unused");
  }
  return plain(line.length <= 80 && /\d/.test(numbers.replace(DATES, "")) ? "unused" : "text");
}

export function readLine(raw: string): LineReading {
  const line = bare(raw);
  const plain = (kind: LineReading["kind"], name = ""): LineReading => ({ kind, name, token: null, line });
  if (line.length > MAX_LINE) return plain(line.includes("₱") ? "unused" : "text");
  const all = findAmounts(line);
  let tokens = all.filter((t) => t.marked);
  // "Total 1100": the label says what the number is.
  if (tokens.length === 0 && all.length === 1 && (all[0].end === line.length || PAID_AFTER.test(line.slice(all[0].end))) && (labelKind(line.slice(0, all[0].start)) || isNameThenAmount(line, all[0]))) tokens = all;
  if (tokens.length === 0) return unreadLine(line);
  const written = trimEndOf(line.slice(0, tokens[0].start), " :=-–—−(");
  const name = written.replace(PAID_NAME, "");
  const token = chosenAmount(line, tokens);
  const paid = name !== written || PAID_AFTER.test(line.slice(token.end));
  const label = labelKind(name);
  if (label && name.length <= 60) return { kind: label, name, token, line };
  const trailing = line.slice(token.end).split(" ").filter(Boolean).length;
  // "Long Full Name: ₱500" and nothing else is surely a person's line.
  const sure = trailing === 0 && /^ ?[:=]/.test(line.slice(written.length));
  return (sure ? isName(name, IMPORT_LIMITS.maxName, 8) : isName(name)) && trailing <= 3 ? { kind: "person", name, token, line, paid } : plain("unused");
}

/** Adds a total, subtotal or charge line; two totals that differ leave the total blank. */
export function addBillLine(bill: ReadBillDraft, kind: "total" | ImportCharge["kind"], label: string, amountMinor: number | null): ReadBillDraft {
  if (kind !== "total") {
    // "Total amount paid" may be the total or only part of it.
    const unread = bill.totalUnread || /^total\b.*\bpaid\b/.test(nameKey(label.replace(/([a-z])([A-Z])/g, "$1 $2")));
    return { ...bill, totalUnread: unread, charges: [...bill.charges, { kind, label: cleanDisplayName(label), amountMinor }] };
  }
  if (amountMinor === null || bill.totalUnread) return { ...bill, totalMinor: null, totalUnread: true };
  if (bill.totalConflict || (bill.totalMinor !== null && bill.totalMinor !== amountMinor)) return { ...bill, totalMinor: null, totalConflict: true };
  return { ...bill, totalMinor: amountMinor };
}

export const shown = (line: string) => cleanDisplayName(line).slice(0, 200);

/** "Payment details:" is a heading; "Ana Reyes:" may be someone whose amount is missing. */
export const HEADING = /\b(?:breakdown|details?|notes?|payments?|pay|summary|split|shares?|gcash|gotyme|bpi|bdo|bank|account|send|each|person|people|everyone|items?|orders?|food|drinks?|due|salamat|thanks?)\b/i;

/** "Ana 500", but not "Dinner for 4", "Split 3" or "Christmas Party 2026". */
function isNameThenAmount(line: string, token: Token): boolean {
  const name = line.slice(0, token.start).trim();
  const isDated = line.replace(PHONE, "").replace(TIME, "").replace(DATES, "") !== line;
  return !isDated && isName(name) && !/\d/.test(name) && !HEADING.test(name) && !/ (?:for|at|of|by|to|sa|ng|no)\.?$/i.test(` ${name}`);
}

/** Whether a line that wasn't used could be someone's share, so adding up the others would leave them out. */
export const mayHideSomeone = (bill: Pick<ReadBillDraft, "unused">) =>
  bill.unused.some((line) => {
    const rest = line.replace(PHONE, "").replace(TIME, "").replace(DATES, "").trim();
    if (rest.endsWith(":")) return rest === line && !/\d/.test(line) && !HEADING.test(line);
    // "Ana 2026" is a year or ₱2,026.
    if (/\d/.test(rest) || /^[^\d:]+ 20\d\d$/.test(line)) return true;
    const name = rest.split(/:| [-–—]/)[0];
    return (!HEADING.test(name) && /(?::| [-–—]) ?\(?\p{L}| \?+$/u.test(rest)) || /\b(?:tbd|tba)\b/i.test(rest);
  });

/** A "Total …" line that isn't the total ("Total food") is pointed out, never hidden. */
export const isOtherTotal = (kind: string, label: string) => kind === "subtotal" && /^total/i.test(label.trim());

/**
 * Free text: names with amounts, bill-wide lines and the title. With `people: false` (the lines around a table) a
 * line that looks like a person is only listed, so a summary under the table can't bill anyone twice.
 */
export function readLines(bill: ReadBillDraft, lines: string[], people = true): ReadBillDraft {
  let result = bill;
  let sawAmount = false;
  const first = lines.findIndex((line) => line.trim() !== "");
  for (const [i, raw] of lines.entries()) {
    // "Christmas Party - 2026" set apart as a heading is a year, not ₱2,026.
    if (i === first && result.title === null && / [·–—-] 20\d\d[*_ ]*$/.test(raw) && (/^\s*(?:#|\*\*.*\*\*\s*$)/.test(raw) || lines[i + 1]?.trim() === "")) {
      result = { ...result, ...titleParts(bare(raw)) };
      continue;
    }
    const read = readLine(raw);
    if (read.kind === "text") {
      const heading = titleParts(read.line);
      const isTitle = !sawAmount && read.line !== "" && read.line.length <= 200 && (result.title === null || (result.date === null && heading.date !== null));
      if (isTitle) result = { ...result, ...heading };
      // "Ben: tatlong daan", "Ben:" or "Ben - pending" below the title may be someone.
      else if (people && sawAmount && isName(read.line)) result = { ...result, unused: [...result.unused, shown(read.line)] };
      else if (people && !DATE_LABEL.test(read.line.split(":")[0]) && /^[^:]{1,40}(?::(?: \S+){0,3}| [-–—](?: \S+){1,3}| \(?(?:tbd|tba|\?+)\)?)$/i.test(read.line)) result = { ...result, unused: [...result.unused, shown(read.line)] };
    } else if (read.kind === "unused" || (read.kind === "person" && !people)) {
      result = { ...result, unused: [...result.unused, shown(read.line)] };
    } else {
      sawAmount = true;
      const token = read.token!;
      // "Ana: 500, Ben: 300" holds someone else too.
      const another = read.kind === "person" && token.minor === null && /\p{L} ?[:=]/u.test(read.line.slice(token.end));
      if (another || isOtherTotal(read.kind, read.name)) result = { ...result, unused: [...result.unused, shown(read.line)] };
      result =
        read.kind === "person"
          ? { ...result, people: [...result.people, person(read.name, token.minor, read.paid && token.minor !== null ? { paidMinor: token.minor, balanceMinor: 0 } : {})] }
          : addBillLine(result, read.kind, read.name, read.kind === "discount" ? token.size : token.minor);
    }
  }
  return result;
}
