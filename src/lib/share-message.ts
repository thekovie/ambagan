import { formatMediumDate, formatShortDate } from "@/lib/dates";
import type { StatementStatus } from "@/lib/enums";
import { formatMinor } from "@/lib/money";

/** One statement, as a message about it needs it. */
export interface MessageShare {
  status: StatementStatus;
  isBill: boolean;
  subscriptionName: string;
  /** "October 2026"; only used for a monthly statement. */
  periodLabel: string;
  currency: string;
  amountMinor: number;
  outstandingMinor: number;
  receivedMinor: number;
  dueAt: Date;
  /** The ambag was changed after it was made. */
  edited: boolean;
  /** Full URL of the page where this one is paid. */
  link: string;
}

export interface MessageReader {
  name: string;
  /** A guest has no account: each line of a longer message carries its own private link. */
  isGuest: boolean;
  /** Full URL of the member's home. */
  dashboardLink: string;
}

const isLate = (s: MessageShare, now: Date) => s.status === "OVERDUE" || (s.status === "UNPAID" && s.dueAt.getTime() < now.getTime());
const isPartly = (s: MessageShare) => s.receivedMinor > 0 && s.outstandingMinor < s.amountMinor;
const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const nameOf = (s: MessageShare) => (s.isBill ? s.subscriptionName : `${s.subscriptionName} ${s.periodLabel}`);
/** "₱500.00", or "₱200.00 left of ₱500.00" */
const left = (s: MessageShare) =>
  isPartly(s) ? `${formatMinor(s.outstandingMinor, s.currency)} left of ${formatMinor(s.amountMinor, s.currency)}` : formatMinor(s.outstandingMinor, s.currency);

function single(first: string, s: MessageShare, now: Date): string {
  const money = (minor: number) => formatMinor(minor, s.currency);
  const what = s.isBill ? s.subscriptionName : `your ${nameOf(s)} share`;
  const due = formatMediumDate(s.dueAt);
  const tail = `See how it was split and how to pay: ${s.link}`;
  if (isLate(s, now)) return `Hi ${first}! A reminder: ${left(s)} for ${what} was due ${due}. ${tail}`;
  if (isPartly(s)) return `Hi ${first}! We got your ${money(s.receivedMinor)} for ${what}, thank you. ${money(s.outstandingMinor)} is left, due ${due}. ${tail}`;
  if (s.edited) {
    const changed = s.isBill ? `${what} was updated. Your share is now` : `${capitalize(what)} was updated. It is now`;
    return `Hi ${first}! ${changed} ${money(s.outstandingMinor)}, due ${due}. ${tail}`;
  }
  const lead = s.isBill ? `Your ambag for ${what}` : capitalize(what);
  return `Hi ${first}! ${lead} is ${money(s.outstandingMinor)}, due ${due}. ${tail}`;
}

/**
 * The text to copy or share to one person about their own shares, or null when there's nothing to say (waiting for
 * a check, cancelled, or settled with no money received). Pass only this person's statements.
 */
export function shareMessage(reader: MessageReader, shares: MessageShare[], now = new Date()): string | null {
  const first = reader.name.trim().split(/\s+/)[0];
  const owed = shares
    .filter((s) => s.status === "UNPAID" || s.status === "OVERDUE")
    .sort((a, b) => Number(isLate(b, now)) - Number(isLate(a, now)) || a.dueAt.getTime() - b.dueAt.getTime());
  if (owed.length === 0) {
    const [s] = shares;
    if (shares.length !== 1 || s.status !== "PAID" || s.receivedMinor <= 0) return null;
    const what = s.isBill ? s.subscriptionName : `your ${nameOf(s)} share`;
    return `Hi ${first}! We got your ${formatMinor(s.receivedMinor, s.currency)} for ${what}. All settled, thank you! ${s.link}`;
  }
  if (owed.length === 1) return single(first, owed[0], now);

  const total = owed.reduce((sum, s) => sum + s.outstandingMinor, 0);
  const lines = owed.map(
    (s) => `${nameOf(s)}: ${left(s)}, ${isLate(s, now) ? "was due" : "due"} ${formatMediumDate(s.dueAt)}${reader.isGuest ? ` ${s.link}` : ""}`,
  );
  return [
    `Hi ${first}! You still have ${formatMinor(total, owed[0].currency)} to pay on Ambagan:`,
    ...lines,
    ...(reader.isGuest ? [] : [`See how to pay: ${reader.dashboardLink}`]),
  ].join("\n");
}

/** "Emailed Dec 20 · Message copied Dec 21". Empty when neither has happened. */
export function remindedLine(s: { lastEmailedAt: Date | null; lastMessagedAt: Date | null; emailOnTheWay: boolean }): string {
  const emailed = s.emailOnTheWay ? "Email on its way" : s.lastEmailedAt ? `Emailed ${formatShortDate(s.lastEmailedAt)}` : null;
  return [emailed, s.lastMessagedAt ? `Message copied ${formatShortDate(s.lastMessagedAt)}` : null].filter(Boolean).join(" · ");
}
