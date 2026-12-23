import { SPLIT_LIMITS } from "@/lib/split/schema";

export const IMPORT_LIMITS = {
  maxChars: 20_000,
  maxPeople: SPLIT_LIMITS.maxParticipants,
  maxItems: SPLIT_LIMITS.maxItems,
  /** Same as `MAX_TITLE_LENGTH` in server/bills/create.ts, which browser code can't import. */
  maxTitle: 80,
  maxName: 80,
} as const;

export type ImportSource = "salo" | "table" | "json" | "csv" | "text";

export interface ImportPerson {
  /** As written, cleaned: shown in the review. */
  name: string;
  /** Without Salo's "(left)" and "(2)": what names are matched on. */
  matchName: string;
  /** The full share; null when missing or unreadable. */
  amountMinor: number | null;
  paidMinor: number;
  /** What the text says is still owed; null when it doesn't say. */
  balanceMinor: number | null;
  overpaid?: boolean;
  /** Order-only text: how many dishes this person had. */
  dishes?: number;
}

/** A line on the whole bill (service, tax, tip, delivery, discount, subtotal): never a person, never added on top. */
export interface ImportCharge {
  kind: "subtotal" | "charge" | "discount";
  label: string;
  amountMinor: number | null;
}

export interface ImportItem {
  /** "Dish ×2", at most 60 characters. */
  label: string;
  /** Indexes into `people`, or "all" for the whole table. */
  sharedBy: number[] | "all";
}

export interface ImportBill {
  source: ImportSource;
  title: string | null;
  date: string | null;
  people: ImportPerson[];
  totalMinor: number | null;
  /** The text gives two different totals. */
  totalConflict: boolean;
  /** The text has a total line that couldn't be read. */
  totalUnread: boolean;
  /** Columns holding numbers that weren't understood; the amounts are blank because of them. */
  unclearColumns: string[];
  charges: ImportCharge[];
  /** Amounts were worked out from food, service and discount columns. */
  workedOut: boolean;
  /** Why the bill isn't finished, in Salo's own words. Empty when it is. */
  openPoints: string[];
  /** Salo's "more/less than Salo's total" receipt lines. */
  receiptNotes: string[];
  /** Lines with money that weren't used. */
  unused: string[];
  /** Order-only text; null for every bill with amounts. */
  items: ImportItem[] | null;
  hasPayments: boolean;
}

/** What a reader returns; `readBill` adds `hasPayments`. */
export type ReadBillDraft = Omit<ImportBill, "hasPayments">;

export function emptyBill(source: ImportSource): ReadBillDraft {
  return { source, title: null, date: null, people: [], totalMinor: null, totalConflict: false, totalUnread: false, unclearColumns: [], charges: [], workedOut: false, openPoints: [], receiptNotes: [], unused: [], items: null };
}
