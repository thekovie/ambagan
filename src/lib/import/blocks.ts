import { nameKey } from "@/lib/names";
import { pesosText } from "@/lib/ocr/apply-bill";
import { trimEndOf } from "./amounts";
import { bare, HEADING, isName, labelKind, PAID_AFTER, PAID_NAME, readLine, readLines, shown, type LineReading } from "./text";
import { emptyBill, type ReadBillDraft } from "./types";

/** Headings over a list, never a person. */
const SECTION = /\b(?:breakfast|brunch|lunch|dinner|snacks?|merienda|receipt|bill|totals?|table|day|date|final|amounts?|owes?|others?|computation)\b/i;
const COST_WORDS = new Set("food meal meals drink drinks beverage beverages dessert desserts main mains item items order orders dish dishes share shared own individual personal cost price amount base portion of the and pagkain inumin".split(" "));
const PAYMENT = /\b(?:paid|payments?|balance|remaining|bayad)\b/i;
const BULLET = /^\s*[-•‣◦+*] /;

const indentOf = (raw: string) => raw.length - raw.trimStart().length;
const isUnder = (raw: string, header: string) => indentOf(raw) > indentOf(header) || (BULLET.test(raw) && !BULLET.test(header));

/** Only words for a cost: any other word may be a person or a dish, and those look the same. */
function isCost(line: LineReading): boolean {
  if (!line.token) return false;
  if (line.kind !== "person") return line.kind !== "total";
  return nameKey(line.name.replace(/\([^()]*\)/g, ""))
    .split(/[^\p{L}]+/u)
    .filter(Boolean)
    .every((word) => COST_WORDS.has(word));
}

/** "Total", "Total for Liza" or "Liza's total", but not the whole bill's "Grand total". */
function isOwnTotal(line: LineReading, name: string): boolean {
  if (!line.token || /\b(?:grand|overall|bill|all|kabuuan)\b/i.test(line.name)) return false;
  const own = new Set([...name.toLowerCase().split(" "), "for"]);
  const rest = line.name.toLowerCase().replace(/['’]s\b/g, "").split(" ");
  return labelKind(rest.filter((word) => !own.has(word)).join(" ")) === "total";
}

interface Block {
  name: string;
  minor: number | null;
  paid: boolean;
  /** The first line after it. */
  end: number;
  /** Lines about payments or without an amount: pointed out, never applied. */
  leftOver: string[];
  hasTotal: boolean;
}

function nextFilled(lines: string[], from: number): number {
  let at = from;
  while (at < lines.length && lines[at].trim() === "") at++;
  return at;
}

/** "**Liza**", "Liza:" or "Liza: ₱100" with that person's costs under it. */
function headerAt(lines: string[], i: number): { name: string; reading: LineReading; first: number } | null {
  const reading = readLine(lines[i]);
  const hasAmount = reading.kind === "person" && reading.token?.minor != null;
  if (!hasAmount && reading.kind !== "text") return null;
  const name = hasAmount ? reading.name : trimEndOf(bare(lines[i]), " :").replace(PAID_NAME, "");
  if (!isName(name) || /\d/.test(name) || labelKind(name) || [HEADING, SECTION, PAYMENT].some((words) => words.test(name))) return null;
  const first = nextFilled(lines, i + 1);
  if (first >= lines.length || !isCost(readLine(lines[first]))) return null;
  return hasAmount && (first !== i + 1 || !isUnder(lines[first], lines[i])) ? null : { name, reading, first };
}

/** One person's block, or null when any line in it could be someone or something else. */
function blockAt(lines: string[], i: number): Block | null {
  const header = headerAt(lines, i);
  if (!header) return null;
  const { name, reading, first } = header;
  const beside = reading.token;
  const totals: (number | null)[] = beside ? [beside.minor] : [];
  const leftOver: string[] = [];
  let paid = Boolean(reading.paid) || PAID_NAME.test(trimEndOf(bare(lines[i]), " :"));
  let costs: number | null = 0;
  let closed = false;
  let at = first;
  for (; at < lines.length; at++) {
    const next = nextFilled(lines, at);
    const isGap = next > at;
    if (next >= lines.length || (isGap && closed)) break;
    const inside = isUnder(lines[next], lines[i]);
    const line = readLine(lines[next]);
    const total = isOwnTotal(line, name);
    const isPayment = !isGap && line.token !== null && PAYMENT.test(line.name);
    // A total set apart from the block is this person's only when it equals their amount or costs; else it's the whole bill's.
    const belongs = total ? line.token!.minor === (beside ? beside.minor : costs) : !beside && !isGap && isCost(line);
    if (!isPayment && (isGap || !inside) && (closed || !belongs)) break;
    at = next;
    if (total) {
      totals.push(line.token!.minor);
      paid ||= PAID_AFTER.test(line.line.slice(line.token!.end));
      closed = true;
    } else if (!line.token || PAYMENT.test(line.name)) leftOver.push(shown(line.line));
    else if (line.kind === "total") break;
    else if (!isCost(line)) return null;
    else if (line.kind !== "subtotal") costs = costs === null || line.token.size === null ? null : costs + (line.kind === "discount" ? -line.token.size : line.token.size);
  }
  const minor = totals.length > 0 && totals.every((t) => t === totals[0]) ? totals[0] : null;
  return { name, minor, paid, end: at, leftOver, hasTotal: totals.length > 0 };
}

/** Free text. A block per person ("**Liza**", "- Food: ₱90", "- Total: ₱100") is first turned into one line each. */
export function readText(lines: string[]): ReadBillDraft {
  const flat: string[] = [];
  const blocks: Block[] = [];
  const seen = new Set<string>();
  const keyOf = (name: string, minor: number | null) => `${nameKey(name)}|${minor}`;
  for (let i = 0; i < lines.length; ) {
    const block = blockAt(lines, i);
    if (block) {
      blocks.push(block);
      seen.add(keyOf(block.name, block.minor));
      flat.push(`${block.name}: ${block.minor === null ? "TBD" : `₱${pesosText(block.minor)}${block.paid ? " (paid)" : ""}`}`);
      i = block.end;
      continue;
    }
    const line = blocks.length > 0 ? readLine(lines[i]) : null;
    // A closing summary repeats people. One with another amount stays, and the review points out the double.
    const isRepeat = line?.kind === "person" && line.token?.minor != null && !line.paid && seen.has(keyOf(line.name, line.token.minor));
    if (!isRepeat) flat.push(lines[i]);
    i++;
  }
  // A single block may be the whole bill's receipt under the place's name.
  if (blocks.filter((b) => b.hasTotal).length < 2) return readLines(emptyBill("text"), lines);
  const bill = readLines(emptyBill("text"), flat);
  return { ...bill, unused: [...bill.unused, ...blocks.flatMap((b) => b.leftOver)] };
}
