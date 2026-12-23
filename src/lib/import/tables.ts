import { cleanDisplayName, nameKey } from "@/lib/names";
import { FOREIGN, parseAmount, parseSigned } from "./amounts";
import { addBillLine, dropWeekday, isOtherTotal, labelKind, person, readLines, shown } from "./text";
import { sumOf } from "./fill";
import { emptyBill, type ImportPerson, type ImportSource, type ReadBillDraft } from "./types";

/** In each list the earlier word wins. */
const COLUMNS = {
  person: ["name", "member", "participant"],
  final: ["final amount", "grand total", "final share", "net amount", "net"],
  total: ["total"],
  share: ["share"],
  due: ["amount due", "total due", "total amount due", "amount owed", "to pay"],
  amount: ["amount"],
  food: ["food"],
  subtotal: ["subtotal", "sub total"],
  paid: ["amount paid", "paid"],
  balance: ["remaining balance", "balance"],
} as const;

/** Added on top of food; a table may have several. */
const CHARGES = ["service charge", "service", "service fee", "vat", "tax", "tip", "delivery", "delivery fee"];
const DISCOUNTS = ["discount"];

type Columns = Partial<Record<keyof typeof COLUMNS, number>> & { charges: number[]; discounts: number[] };

interface Grid {
  /** Null for two columns with no header: name, amount. */
  header: string[] | null;
  rows: string[][];
}

/** "amountDue", "amount_due" and "Amount Due (₱)" are the same column. */
const columnKey = (cell: string) =>
  nameKey(cell.slice(0, 40).replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_*]+/g, " ").replace(/\([^()]*\)/g, ""));

function columnsOf(header: string[]): Columns {
  const keys = header.map(columnKey);
  const found = Object.entries(COLUMNS).flatMap(([name, words]) => {
    const at = words.map((word) => keys.indexOf(word)).find((i) => i >= 0);
    return at === undefined ? [] : [[name, at]];
  });
  const every = (words: string[]) => keys.flatMap((key, i) => (words.includes(key) ? [i] : []));
  return { ...Object.fromEntries(found), charges: every(CHARGES), discounts: every(DISCOUNTS) };
}

const hasHeader = (cells: string[]) => {
  const columns = columnsOf(cells);
  const known = Object.keys(columns).length - 2 + columns.charges.length + columns.discounts.length;
  return columns.person !== undefined && (known > 1 || cells.length > 2);
};

/** Which column is what, per the order of preference for the final amount. */
function roles(columns: Columns) {
  const parts = columns.charges.length + columns.discounts.length > 0;
  // "Share" beside a service column may be the share before it.
  const share = parts ? undefined : columns.share;
  const hasTotal = (columns.final ?? columns.total ?? share) !== undefined;
  const final = columns.final ?? columns.total ?? share ?? columns.due ?? (parts ? undefined : columns.amount);
  return {
    final,
    balance: columns.balance ?? (hasTotal ? columns.due : undefined),
    food: columns.food ?? columns.subtotal ?? (!hasTotal && parts ? columns.amount : undefined),
  };
}

/** Columns with numbers that nothing reads. Only an explicit final column makes them safe to ignore. */
function unclear(header: string[], rows: string[][], columns: Columns): string[] {
  const { final, food, balance } = roles(columns);
  if (final !== undefined && final !== columns.amount) return [];
  const known = [columns.person, final, food, food === undefined ? undefined : columns.subtotal, columns.paid, balance, ...columns.charges, ...columns.discounts];
  return header.filter((cell, i) => !known.includes(i) && !/^(?:|#|no\.?|id)$/.test(columnKey(cell)) && rows.some((row) => /\d/.test(row[i] ?? "")));
}

/** Food plus charges less discounts, when there is no final column. */
function workOut(cells: string[], columns: Columns, food: number | undefined): number | null {
  const foodMinor = food === undefined ? null : parseAmount(cells[food] ?? "");
  const optional = (at: number) => {
    const cell = (cells[at] ?? "").trim();
    return cell === "" || cell === "-" ? 0 : (parseSigned(cell)?.minor ?? null);
  };
  const charges = columns.charges.map((at) => (/^[-−]/.test((cells[at] ?? "").trim()) && optional(at) !== 0 ? null : optional(at)));
  const discounts = columns.discounts.map(optional);
  if (foodMinor === null || [...charges, ...discounts].includes(null)) return null;
  const total = foodMinor + sumOf(charges) - sumOf(discounts);
  return total < 0 ? null : total;
}

interface Row {
  person: ImportPerson;
  unused: string | null;
}

function readRow(name: string, cells: string[], columns: Columns, width: number, blank: boolean): Row {
  const { final, balance, food } = roles(columns);
  // A row wider than its header has an unquoted comma in an amount.
  const broken = cells.length > width;
  const cell = (at: number | undefined) => (at === undefined || broken ? "" : (cells[at] ?? "").trim());
  const amount = broken || blank ? null : final !== undefined ? parseAmount(cell(final)) : workOut(cells, columns, food);
  const paidCell = cell(columns.paid);
  const paid = paidCell === "" ? 0 : parseAmount(paidCell);
  const owed =
    balance !== undefined && cell(balance) !== ""
      ? parseAmount(cell(balance))
      : amount === null || paid === null
        ? null
        : Math.max(0, amount - paid);
  const over = amount !== null && paid !== null && paid > amount;
  return {
    person: person(name, amount, { paidMinor: paid ?? 0, balanceMinor: owed, ...(over && { overpaid: true }) }),
    unused: paid === null ? `${cleanDisplayName(name)}: paid "${cleanDisplayName(paidCell)}"`.slice(0, 200) : null,
  };
}

/** Markdown bold and code marks are not part of a cell. */
const unmarked = (cell: string) => cell.replace(/\*\*|__|`/g, "").trim();

function readGrid(source: ImportSource, grid: Grid): ReadBillDraft {
  const header = grid.header?.map(unmarked) ?? null;
  // "Total (USD)": the numbers under it aren't pesos.
  const rows = grid.rows.map((row) => row.map((cell, i) => (header && FOREIGN.test(header[i] ?? "") && /\d/.test(cell) ? `${unmarked(cell)} USD` : unmarked(cell))));
  const columns: Columns = header ? columnsOf(header) : { person: 0, amount: 1, charges: [], discounts: [] };
  const width = header?.length ?? 2;
  const unclearColumns = header ? unclear(header, rows, columns) : [];
  const blank = unclearColumns.length > 0;
  const { final, food } = roles(columns);
  let bill: ReadBillDraft = { ...emptyBill(source), workedOut: !blank && final === undefined && food !== undefined, unclearColumns: unclearColumns.map(shown) };
  for (const cells of rows) {
    const name = cleanDisplayName((cells[columns.person ?? 0] ?? "").replace(/\*|__/g, ""));
    if (!name) {
      if (cells.some((c) => parseSigned(c))) bill = { ...bill, unused: [...bill.unused, shown(cells.join(" | "))] };
      continue;
    }
    const kind = labelKind(name);
    const row = readRow(name, cells, columns, width, blank);
    if (kind) {
      // A total counts only through its final column, never worked out from the parts.
      // A charge row may only fill one cell, not the final column.
      const filled = cells.map((c) => parseSigned(c)).filter((v) => v !== null);
      const single = filled.length === 1 ? filled[0]!.minor : null;
      const total = blank || final === undefined || cells.length > width ? null : parseAmount(cells[final] ?? "");
      const value = kind === "total" ? total : kind === "discount" ? single : (row.person.amountMinor ?? single);
      bill = addBillLine(bill, kind, name, value);
      if (isOtherTotal(kind, name)) bill = { ...bill, unused: [...bill.unused, shown(cells.filter(Boolean).join(" | "))] };
    } else {
      bill = { ...bill, people: [...bill.people, row.person], unused: row.unused ? [...bill.unused, row.unused] : bill.unused };
    }
  }
  return bill;
}

/** The lines around a table give the title and totals. */
const withOutside = (bill: ReadBillDraft, outside: string[]) => readLines(bill, outside, false);

function markdownCells(line: string): string[] {
  const cells = line.trim().split("|").map(unmarked);
  return cells.slice(1, cells[cells.length - 1] === "" ? -1 : undefined);
}

export function readMarkdown(lines: string[]): ReadBillDraft | null {
  const isRow = (line: string) => line.trimStart().startsWith("|");
  const isRule = (cells: string[]) => cells.every((c) => /^:?-*:?$/.test(c));
  const table = lines.filter(isRow).map(markdownCells);
  const rows = table.filter((cells) => !isRule(cells));
  if (rows.length === 0) return null;
  const header = hasHeader(rows[0]) ? rows[0] : null;
  if (!header && rows[0].length !== 2) return null;
  // The row above the dashes is a header even when its words aren't ones we know.
  const titled = header !== null || (table[1] !== undefined && isRule(table[1]));
  return withOutside(readGrid("table", { header, rows: titled ? rows.slice(1) : rows }), lines.filter((l) => !isRow(l)));
}

/** One line of CSV or tab-separated text; quoted cells may hold the delimiter. */
function splitCells(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"' && quoted && line[i + 1] === '"') cell += line[++i];
    else if (char === '"' && (quoted || cell.trim() === "")) quoted = !quoted;
    else if (char === delimiter && !quoted) {
      cells.push(cell.trim());
      cell = "";
    } else cell += char;
  }
  return [...cells, cell.trim()];
}

/** "Ana,250": a name with no digits or punctuation of a sentence, then an amount. */
const isPair = (cells: string[]) => cells.length === 2 && /\p{L}/u.test(cells[0]) && !/[\d:₱=]/.test(cells[0]) && parseSigned(cells[1]) !== null;

/** A name then only numbers, whole or split by an unquoted comma: a row of a headerless CSV. */
const isRow = (cells: string[]) =>
  cells.length > 1 && /\p{L}/u.test(cells[0]) && !/[\d:₱=]/.test(cells[0]) && cells.slice(1).every((c) => /^(?:|-|\?|tbd|tba|n\/a)$|^[-−]?(?:₱|php|p)? ?\d/i.test(c) || FOREIGN.test(c));

export function readDelimited(lines: string[]): ReadBillDraft | null {
  const delimiter = lines.some((line) => line.includes("\t")) ? "\t" : ",";
  const grid = lines.map((line) => splitCells(line, delimiter));
  let start = grid.findIndex(hasHeader);
  const header = start < 0 ? null : grid[start];
  if (header) start += 1;
  else {
    start = grid.findIndex((cells, i) => grid[i + 1] !== undefined && isRow(cells) && isRow(grid[i + 1]) && (isPair(cells) || isPair(grid[i + 1])));
    if (start < 0) return null;
  }
  let end = start;
  while (end < grid.length && grid[end].length > 1 && lines[end].trim()) end++;
  const outside = [...lines.slice(0, header ? start - 1 : start), ...lines.slice(end)];
  return withOutside(readGrid("csv", { header, rows: grid.slice(start, end) }), outside);
}

type Json = Record<string, unknown>;

const BLOCKED = new Set(["__proto__", "constructor", "prototype"]);
const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const entries = (value: Json) => Object.entries(value).filter(([key]) => !BLOCKED.has(key));
const scalar = (value: unknown) => (typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? String(value) : "");
const isPeople = (value: unknown): value is Json[] => Array.isArray(value) && value.length > 0 && value.every(isObject);

/** Keys that name the same column ("finalAmount", "final_amount") share it. */
function gridOf(list: Json[]): Grid {
  const rows = list.map((item) => new Map(entries(item).map(([key, value]) => [columnKey(key), scalar(value)])));
  const header = [...new Set(rows.flatMap((row) => [...row.keys()]))].slice(0, 30);
  return { header, rows: rows.map((row) => header.map((key) => row.get(key) ?? "")) };
}

/** `{"Ana": 250, "total": 500}`: every other key is a name or a bill-wide line. */
function pairsGrid(data: Json): Grid {
  const rows = entries(data).filter(([key, value]) => !["title", "date", "name"].includes(key.toLowerCase()) && (typeof value !== "object" || value === null || labelKind(key) === "total"));
  return { header: null, rows: rows.map(([key, value]) => [key, scalar(value)]) };
}

/** An account or phone number isn't a share. */
const isShare = (value: unknown) => parseSigned(scalar(value)) !== null && !/^0\d|\d{10}/.test(scalar(value));

const PEOPLE_KEY = /people|person|participant|member|friend|owe/i;
/** Groups of dishes, payments or bill-wide figures. */
const OTHER_KEY = /item|dish|order|menu|price|paid|payment|summary/i;

/** The group that holds the people: by its name, else a list, else the pairs with the most amounts ("meta": {"pax": 2} isn't one). */
function peopleGroup(data: Json): Json | Json[] | undefined {
  const groups = entries(data).filter(
    (entry): entry is [string, Json | Json[]] => isPeople(entry[1]) || (isObject(entry[1]) && entries(entry[1]).some(([key, value]) => !labelKind(key) && !isObject(value))),
  );
  const likely = groups.filter(([key]) => !OTHER_KEY.test(key));
  const named = likely.find(([key]) => PEOPLE_KEY.test(key)) ?? likely.find(([, value]) => isPeople(value)) ?? likely.find(([key]) => /share|split/i.test(key));
  if (named) return named[1];
  const count = (value: Json) => entries(value).filter(([key, v]) => !labelKind(key) && isShare(v)).length;
  const best = likely.flatMap(([, value]) => (isObject(value) ? [value] : [])).sort((a, b) => count(b) - count(a))[0];
  const own = count(Object.fromEntries(entries(data).filter(([key]) => !/^(?:table|pax|guests|count|id)$/i.test(key))));
  if (best && count(best) > Math.max(1, own)) return best;
  return own > 1 ? undefined : groups.find(([, value]) => isPeople(value))?.[1];
}

function parseJson(text: string): unknown {
  const body = text.trim().replace(/^```(?:json)?\n?/i, "").replace(/```$/, "").trim();
  if (!body.startsWith("{") && !body.startsWith("[")) return null;
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

function withHeading(bill: ReadBillDraft, data: Json): ReadBillDraft {
  const field = (...keys: string[]) => entries(data).find(([key]) => keys.includes(key.toLowerCase()) && typeof data[key] === "string")?.[1] as string | undefined;
  const title = cleanDisplayName(field("title") ?? field("name") ?? "");
  const date = dropWeekday(cleanDisplayName(field("date") ?? ""));
  return { ...bill, title: title || null, date: date || null };
}

/** A list of people, an object with the people inside, or name-to-amount pairs. */
export function readJson(text: string): ReadBillDraft | null {
  const data = parseJson(text);
  if (isPeople(data)) return readGrid("json", gridOf(data));
  if (!isObject(data)) return null;
  const group = peopleGroup(data);
  if (!group) return withHeading(readGrid("json", pairsGrid(data)), data);
  let bill = withHeading(readGrid("json", Array.isArray(group) ? gridOf(group) : pairsGrid(group)), data);
  for (const [key, value] of entries(data)) {
    const kind = labelKind(key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " "));
    const signed = kind ? parseSigned(scalar(value)) : null;
    // An unreadable total is still a total.
    if (kind && (signed || kind === "total")) bill = addBillLine(bill, kind, key, signed && (kind === "discount" || !signed.negative) ? signed.minor : null);
    if (kind && isOtherTotal(kind, key)) bill = { ...bill, unused: [...bill.unused, shown(`${key}: ${scalar(value)}`)] };
  }
  return bill;
}
