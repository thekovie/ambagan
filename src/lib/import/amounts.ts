import { parsePesosToMinor } from "@/lib/money";

export interface Signed {
  minor: number;
  negative: boolean;
}

/** A whole field that is one peso amount ("₱1,234.56", "PHP 50", "-₱20"). Null for anything else; nothing is rounded. */
export function parseSigned(raw: string): Signed | null {
  if (raw.length > 40 || /\d\s+\d/.test(raw)) return null;
  const match = /^([-−])?(?:₱|php|p)?([-−])?([\d.,]+)(?:php|pesos?)?$/i.exec(raw.replace(/\s+/g, ""));
  if (!match) return null;
  const minor = parsePesosToMinor(match[3]);
  return minor === null ? null : { minor, negative: Boolean(match[1] || match[2]) };
}

/** As `parseSigned`, but a negative amount counts as missing: nobody is owed money by a paste. */
export function parseAmount(raw: string): number | null {
  const signed = parseSigned(raw);
  return signed && !signed.negative ? signed.minor : null;
}

export interface Token {
  start: number;
  end: number;
  /** Null when unreadable: too many decimals, "50,50", another currency, or negative. */
  minor: number | null;
  /** Magnitude even when negative, for discount lines. */
  size: number | null;
  /** Written like money (currency sign, after a separator, or two decimals), not just any number. */
  marked: boolean;
}

const MONEY = /([-−])?((?:₱|PHP|Php|php|US\$|USD|EUR|P(?=\d)|[$€£¥]) ?)?([-−])?(\d[\d.,]*)/g;
/** Whole words only: Mark, Mara and Junjun are names. */
export const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?![a-z])";
const MONTH_BEFORE = new RegExp(`\\b${MONTH}\\.? ?$`, "i");
// "50 may kulang" is Tagalog, not the 50th of May.
const MONTH_AFTER = new RegExp(`^ (?:of )?(?!may +\\p{L})${MONTH}`, "iu");
/** A currency that isn't pesos, written as a sign or a word. */
export const FOREIGN = /[$€£¥₩]|(?<![a-z])(?:usd|eur|jpy|sgd|hkd|krw|dollars?|euros?|yen|won)(?![a-z'’])/i;
const FOREIGN_AFTER = new RegExp(`^ ?(?:${FOREIGN.source})`, "i");

/** Numbers that are part of a word, date, time, percentage, quantity or phone number are not amounts. */
function isNotMoney(line: string, start: number, end: number, digits: string, currency: boolean): boolean {
  const before = line.slice(Math.max(0, start - 12), start);
  const after = line.slice(end, end + 16);
  // Phone and account numbers.
  if (/^0\d|^\d{10,}$/.test(digits)) return true;
  if (/[\p{L}\p{N}×/#]$/u.test(before) || /\d[:.,]$/.test(before)) return true;
  if (/^(?!php|pesos?\b)[\p{L}%/×]/iu.test(after) || /^:\d/.test(after)) return true;
  return !currency && /^\d{1,2}$/.test(digits) && Number(digits) <= 31 && (MONTH_BEFORE.test(before) || MONTH_AFTER.test(after));
}

/** Every amount-like number in one line of chat text. */
export function findAmounts(line: string): Token[] {
  const tokens: Token[] = [];
  for (const match of line.matchAll(MONEY)) {
    const [all, lead, currency = "", inner, run] = match;
    const digits = run.replace(/[.,]+$/, "");
    const end = match.index + all.length - (run.length - digits.length);
    // "Ana-500" is a dash between name and amount, not a minus.
    const dashAfterWord = Boolean(lead) && /\p{L}$/u.test(line.slice(0, match.index));
    const start = dashAfterWord ? match.index + 1 : match.index;
    const foreign = FOREIGN_AFTER.test(line.slice(end, end + 10));
    if (!foreign && isNotMoney(line, start, end, digits, Boolean(currency))) continue;
    // "1.5 k" is not 1.50.
    const unreadable = foreign || /^ k(?![a-z])/i.test(line.slice(end, end + 3));
    const negative = Boolean(inner) || (Boolean(lead) && !dashAfterWord);
    const size = unreadable || FOREIGN.test(currency) ? null : parsePesosToMinor(digits);
    const marked = unreadable || Boolean(currency) || negative || /\.\d\d$/.test(digits) || /[:=+\-–—−] ?$/.test(line.slice(Math.max(0, start - 2), start));
    tokens.push({ start, end, minor: negative ? null : size, size, marked });
  }
  return tokens;
}

/** Drops characters from the end without a backtracking regex. */
export function trimEndOf(text: string, chars: string): string {
  let end = text.length;
  while (end > 0 && chars.includes(text[end - 1])) end--;
  return text.slice(0, end);
}
