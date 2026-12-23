import { pesosText } from "@/lib/ocr/apply-bill";
import { SPLIT_LIMITS } from "@/lib/split/schema";
import { trimEndOf } from "./amounts";
import { mayHideSomeone } from "./text";
import { IMPORT_LIMITS, type ImportBill, type ImportPerson } from "./types";

/** Full shares, or only what the text says is still owed. */
export type AmountsMode = "full" | "remaining";

export interface Fill {
  /** Null: leave the name field alone. */
  title: string | null;
  /** "" leaves the total blank for the admin. */
  totalText: string;
  method: "EXACT" | "ITEMS";
  /** Everyone in the split: person id to their amount field ("" when unknown, and always "" for items). */
  rows: Record<string, string>;
  items: { label: string; priceText: ""; assignees: string[] }[];
  openPoints: string[];
}

export interface FillArgs {
  bill: ImportBill;
  /** One per pasted person, new guests already created; null = left out. */
  ids: (string | null)[];
  amounts: AmountsMode;
  currentUserId: string;
}

/** "Agave · Dec 17", cutting the name rather than the date when it is too long. */
export function billTitle(title: string | null, date: string | null): string | null {
  if (!title) return null;
  const suffix = date ? ` · ${date}` : "";
  const room = IMPORT_LIMITS.maxTitle - suffix.length;
  return room > 0 ? trimEndOf(title.slice(0, room), " ") + suffix : title.slice(0, IMPORT_LIMITS.maxTitle);
}

export const sumOf = (values: (number | null)[]) => values.reduce<number>((sum, v) => sum + (v ?? 0), 0);

interface Row {
  id: string;
  person: ImportPerson;
  own: boolean;
  /** What goes in the amount field. */
  minor: number | null;
}

/** The people who end up in the split. In "remaining", friends who owe nothing are left out. */
export function filledRows({ bill, ids, amounts, currentUserId }: FillArgs): Row[] {
  return bill.people.flatMap((person, i) => {
    const id = ids[i];
    if (!id) return [];
    const own = id === currentUserId;
    const minor = amounts === "full" || own ? person.amountMinor : person.balanceMinor;
    return amounts === "remaining" && !own && minor === 0 ? [] : [{ id, person, own, minor }];
  });
}

/** Why no total can be worked out, or null when `minor` is the total to fill in. */
export type TotalReason = "unfinished" | "unread" | "unused" | "conflict" | "charges" | "missing" | "balance";

export function filledTotal(args: FillArgs): { minor: number | null; reason: TotalReason | null } {
  const { bill, ids, amounts, currentUserId } = args;
  const none = (reason: TotalReason) => ({ minor: null, reason });
  if (bill.openPoints.length > 0) return none("unfinished");
  if (bill.totalConflict) return none("conflict");
  if (bill.totalUnread) return none("unread");
  const rows = filledRows(args);
  const friends = amounts === "remaining" ? bill.people.filter((_, i) => ids[i] && ids[i] !== currentUserId) : [];
  if (friends.some((p) => p.balanceMinor === null)) return none("balance");
  if (bill.totalMinor !== null) {
    if (friends.some((p) => p.amountMinor === null)) return none("missing");
    const paid = sumOf(friends.map((p) => p.amountMinor! - p.balanceMinor!));
    return { minor: Math.max(0, bill.totalMinor - paid), reason: null };
  }
  if (bill.charges.some((c) => c.kind !== "subtotal")) return none("charges");
  // A person may be among the lines that weren't used.
  if (mayHideSomeone(bill)) return none("unused");
  if (rows.length === 0 || rows.some((r) => r.minor === null)) return none("missing");
  return { minor: sumOf(rows.map((r) => r.minor)), reason: null };
}

function filledItems(bill: ImportBill, ids: (string | null)[]): Fill["items"] {
  const everyone = [...new Set(ids.filter((id) => id !== null))];
  return (bill.items ?? []).slice(0, SPLIT_LIMITS.maxItems).map((item) => ({
    label: item.label,
    priceText: "",
    assignees: item.sharedBy === "all" ? everyone : [...new Set(item.sharedBy.flatMap((i) => ids[i] ?? []))],
  }));
}

/** The builder's field values for a pasted bill. It replaces the whole split; nothing here is added to what was typed. */
export function fillBuilder(args: FillArgs): Fill {
  const { bill, ids } = args;
  const base = { title: billTitle(bill.title, bill.date), openPoints: bill.openPoints };
  if (bill.items) {
    const rows = Object.fromEntries(ids.flatMap((id) => (id ? [[id, ""]] : [])));
    return { ...base, totalText: "", method: "ITEMS", rows, items: filledItems(bill, ids) };
  }
  const total = filledTotal(args).minor;
  const rows = Object.fromEntries(filledRows(args).map((r) => [r.id, r.minor === null ? "" : pesosText(r.minor)]));
  return { ...base, totalText: total === null ? "" : pesosText(total), method: "EXACT", rows, items: [] };
}
