import { cleanDisplayName } from "@/lib/names";
import { parseAmount, trimEndOf } from "./amounts";
import { dropWeekday, person } from "./text";
import { emptyBill, type ImportItem, type ImportPerson, type ReadBillDraft } from "./types";

// Reads the text Salo copies: its `lib/kkb.ts` (kkbText), `lib/kkb-record.ts` (recordText) and `lib/summary.ts`.

const RECORD_HEADS = ["Orders", "Corrections", "Served", "Receipt", "Payments"];
const AMOUNT_START = /[-−]?₱|no prices yet/;
const UNCONFIRMED = /^Round \d+ was never confirmed with the waiter/;
const MAX_LABEL = 60;
const NOT_FINAL = "Some amounts aren't final yet.";

const tidy = (lines: string[]) => lines.map((line) => line.replace(/\s+/g, " ").trim());

/** Lines that say a bill isn't finished, wherever the text was cut. */
const CUT_SHORT = /(?:\d so far|\S no prices yet)$|^Not yet settled:|^Service charge not /i;
/** Salo puts no colon or dash between a name and its amount. */
const SALO_PERSON = /^[^:=₱]*[^:=₱\s\-–—] (?:[-−]?₱\d|no prices yet)/;

/** What to show when a text that isn't Salo's whole copy says it isn't finished. */
export function cutShortPoints(lines: string[]): string[] {
  const found = tidy(lines).filter((line) => CUT_SHORT.test(line));
  const points = found.filter((line) => /^Service charge not /i.test(line)).map(cleanDisplayName);
  return found.length && !points.length ? [NOT_FINAL] : points;
}

export function isSaloText(lines: string[]): boolean {
  const clean = tidy(lines);
  if (clean.some((line) => line === "Made with Salo" || line.startsWith("Total not final:") || line.startsWith("Who ordered what ("))) return true;
  return clean.some((line) => CUT_SHORT.test(line)) && clean.some((line) => SALO_PERSON.test(line));
}

/** Salo's "Copy order" for the waiter: dishes and counts, nobody's name. */
export function isWaiterTicket(lines: string[]): boolean {
  const clean = tidy(lines);
  return !isSaloText(lines) && clean.some((line) => /^Total: \d+ items?$/.test(line)) && clean.some((line) => /×\d+$/.test(line));
}

/** The heading is "Title · date"; chat text copied above it is skipped. */
function heading(lines: string[]): { index: number; title: string | null; date: string | null } {
  const money = lines.findIndex((line) => AMOUNT_START.test(line) || /: \d+ items?$/.test(line));
  const first = lines.findIndex(Boolean);
  const dotted = lines.findIndex((line, i) => line.includes(" · ") && !line.startsWith("Total") && (i === first || money < 0 || i < money));
  if (dotted >= 0) {
    const at = lines[dotted].lastIndexOf(" · ");
    return { index: dotted, title: cleanDisplayName(lines[dotted].slice(0, at)), date: dropWeekday(cleanDisplayName(lines[dotted].slice(at + 3))) };
  }
  if (first >= 0 && first !== money && !AMOUNT_START.test(lines[first])) return { index: first, title: cleanDisplayName(lines[first]), date: null };
  return { index: -1, title: null, date: null };
}

/** "Name  ₱food [+ ₱x service][ − ₱y label…][ = ₱final][ so far]". The final amount follows the last "=". */
function personLine(line: string): { person: ImportPerson; soFar: boolean } | null {
  const at = line.search(AMOUNT_START);
  const name = line.slice(0, Math.max(at, 0)).trim();
  if (!name) return null;
  let rest = line.slice(at);
  const soFar = rest.endsWith(" so far");
  if (soFar) rest = rest.slice(0, -" so far".length);
  const equals = rest.lastIndexOf("=");
  const amount = parseAmount(equals < 0 ? rest : rest.slice(equals + 1));
  return { person: person(name, amount), soFar: soFar || rest.includes("no prices yet") };
}

interface Payment {
  name: string;
  paidMinor: number;
  left: string;
}

function paymentLine(line: string): Payment | null {
  const match = /^(.*) paid (₱[\d,.]+) · (.*)$/.exec(line);
  const paidMinor = match && parseAmount(match[2]);
  return match && paidMinor !== null ? { name: cleanDisplayName(match[1]), paidMinor: paidMinor!, left: match[3] } : null;
}

function balanceAfter(left: string): number | null {
  if (left === "paid" || left === "paid so far" || left.startsWith("nothing to pay")) return 0;
  return left.endsWith(" left") ? parseAmount(left.slice(0, -" left".length)) : null;
}

/** Payments rows are matched to people by their line's name, in order when two share it. */
function withPayments(people: ImportPerson[], payments: Payment[]): ImportPerson[] {
  const rest = [...payments];
  return people.map((p) => {
    const at = rest.findIndex((payment) => payment.name === p.name);
    if (at < 0) return p;
    const [payment] = rest.splice(at, 1);
    return { ...p, paidMinor: payment.paidMinor, balanceMinor: balanceAfter(payment.left), overpaid: p.amountMinor !== null && payment.paidMinor > p.amountMinor };
  });
}

interface KkbState {
  section: string;
  /** Set by the total line or the record: no person lines after it. */
  closed: boolean;
  people: ImportPerson[];
  payments: Payment[];
  totalMinor: number | null;
  reasons: string[];
  points: string[];
  receiptNotes: string[];
  unused: string[];
  unfinished: boolean;
}

/** Lines inside the appended record; only payments, pending corrections and the receipt verdict matter. */
function recordLine(state: KkbState, line: string): void {
  if (state.section === "Corrections" && line.endsWith("(waiting for the waiter)")) state.points.push(line);
  if (state.section === "Receipt" && /(?:more|less) than Salo's total/.test(line)) state.receiptNotes.push(line);
  if (state.section !== "Payments") return;
  const payment = paymentLine(line);
  if (!payment) return;
  if (payment.left === "paid so far") state.unfinished = true;
  state.payments.push(payment);
}

/** The footer lines that say the bill isn't finished. */
function footerLine(state: KkbState, line: string): boolean {
  if (line.startsWith("Total not final:")) {
    state.reasons.push(...line.slice("Total not final:".length).split(",").map((r) => r.trim()).filter(Boolean));
  } else if (/^(?:Not assigned:|Service charge not |Changes waiting for the waiter:)/.test(line) || UNCONFIRMED.test(line)) {
    state.points.push(line);
  } else if (line === "Not yet settled:") {
    state.section = "open";
    state.unfinished = true;
  } else if (line.startsWith("Total ") && parseAmount(line.slice(6)) !== null) {
    state.totalMinor = parseAmount(line.slice(6));
    state.section = "";
  } else return false;
  if (line.startsWith("Total")) state.closed = true;
  return true;
}

function kkbLine(state: KkbState, line: string): void {
  if (!line) {
    if (state.section === "open") state.section = "";
  } else if (line === "Made with Salo") {
    state.section = "";
    state.closed = true;
  } else if (RECORD_HEADS.includes(line)) {
    state.section = line;
    state.closed = true;
  } else if (footerLine(state, line)) {
    return;
  } else if (state.section === "open") {
    state.points.push(`Not yet settled: ${line}`);
  } else if (state.section) {
    recordLine(state, line);
  } else {
    const read = state.closed ? null : personLine(line);
    if (read) {
      state.people.push(read.person);
      state.unfinished ||= read.soFar;
    } else if (line.includes("₱") || (!state.closed && /\d/.test(line))) state.unused.push(line.slice(0, 200));
  }
}

function readKkb(lines: string[]): ReadBillDraft {
  const head = heading(lines);
  const state: KkbState = { section: "", closed: false, people: [], payments: [], totalMinor: null, reasons: [], points: [], receiptNotes: [], unused: [], unfinished: false };
  for (const line of lines.slice(head.index + 1)) kkbLine(state, line);
  const points = [...state.reasons, ...state.points].map(cleanDisplayName);
  return {
    ...emptyBill("salo"),
    title: head.title,
    date: head.date,
    people: withPayments(state.people, state.payments),
    totalMinor: state.totalMinor,
    openPoints: points.length === 0 && state.unfinished ? [NOT_FINAL] : points,
    receiptNotes: state.receiptNotes.map(cleanDisplayName),
    unused: state.unused.map(cleanDisplayName),
  };
}

interface Section {
  /** The person, when the section is one person's. */
  owner: string | null;
  /** Who shares it: names, everyone, or nobody. */
  names: string[] | "all";
}

/** "Name[ (note)]" from a "who ordered what" section heading. */
function section(title: string): Section {
  const shared = title.indexOf(" (shared by ");
  if (title.endsWith(" (shared by the table)")) return { owner: null, names: "all" };
  if (title.endsWith(" (not assigned to anyone)") || title.endsWith(" (members not set)")) return { owner: null, names: [] };
  if (shared >= 0 && title.endsWith(")")) return { owner: null, names: title.slice(shared + " (shared by ".length, -1).split(", ") };
  const name = title.endsWith(" (host)") ? title.slice(0, -" (host)".length) : title;
  return { owner: name, names: [name] };
}

/** "Dish ×2", cut in the dish name so the count survives. */
function dishLabel(dish: string, count: string): string {
  const times = ` ×${count.slice(0, 4)}`;
  return `${trimEndOf(cleanDisplayName(dish).slice(0, MAX_LABEL - times.length), " ")}${times}`;
}

function readOrders(lines: string[]): ReadBillDraft {
  const head = heading(lines);
  const people: ImportPerson[] = [];
  const items: ImportItem[] = [];
  const points: string[] = [];
  let current: Section | null = null;
  const indexOf = (raw: string) => {
    const name = cleanDisplayName(raw);
    const at = people.findIndex((p) => p.name === name);
    return at >= 0 ? at : people.push(person(name, null, { dishes: 0 })) - 1;
  };
  for (const line of lines.slice(head.index + 1)) {
    const title = /^(.*): \d+ items?$/.exec(line);
    const dish = /^(.*) ×(\d+)$/.exec(line);
    if (!line) current = null;
    else if (line.startsWith("Changes waiting for the waiter:") || UNCONFIRMED.test(line)) points.push(cleanDisplayName(line));
    else if (title) {
      current = section(title[1]);
      if (current.owner) indexOf(current.owner);
    } else if (dish && current) {
      const sharedBy = current.names === "all" ? "all" : current.names.map(indexOf);
      items.push({ label: dishLabel(dish[1], dish[2]), sharedBy });
      for (const i of sharedBy === "all" ? [] : sharedBy) people[i] = { ...people[i], dishes: (people[i].dishes ?? 0) + Number(dish[2]) };
    }
  }
  return { ...emptyBill("salo"), title: head.title, date: head.date, people, items, openPoints: points };
}

export function readSalo(lines: string[]): ReadBillDraft {
  const clean = tidy(lines);
  return clean.some((line) => line.startsWith("Who ordered what (")) ? readOrders(clean) : readKkb(clean);
}
