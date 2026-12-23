import { asc, eq, inArray } from "drizzle-orm";
import { isPlaceholderEmail } from "@/lib/guest";
import type { MessageShare } from "@/lib/share-message";
import { effectiveStatus, statementTitle } from "@/lib/statement-view";
import { periodLabel } from "@/server/billing/period";
import type { Db } from "@/server/db/client";
import { bills, statements, users } from "@/server/db/schema";
import { statementsOnTheWay } from "@/server/email/queue";
import { paymentSummaries } from "@/server/payments/received";
import { shareLinkPath } from "@/server/share/token";

export interface OwedStatement extends MessageShare {
  id: string;
  /** "Dinner · Ambag" or "Spotify · October 2026" */
  title: string;
  reference: string;
  lastEmailedAt: Date | null;
  lastMessagedAt: Date | null;
  emailOnTheWay: boolean;
}

export interface Debtor {
  userId: string;
  name: string;
  email: string | null;
  isGuest: boolean;
  isActive: boolean;
  currency: string;
  totalMinor: number;
  count: number;
  overdueCount: number;
  /** The most recent of any of their statements. */
  lastEmailedAt: Date | null;
  lastMessagedAt: Date | null;
  emailOnTheWay: boolean;
  /** Overdue first. Pass to shareMessage with this person. */
  statements: OwedStatement[];
}

const latest = (dates: (Date | null)[]) => dates.reduce((a, b) => (b && (!a || b > a) ? b : a), null);

/** Everyone with an unpaid or overdue statement: those with something overdue first, then by name. Admin only. */
export function listWhoStillOwes(db: Db, { appUrl, now = new Date(), secret }: { appUrl: string; now?: Date; secret?: string }): Debtor[] {
  const rows = db
    .select({ statement: statements, user: users, revision: bills.revision })
    .from(statements)
    .innerJoin(users, eq(users.id, statements.userId))
    .leftJoin(bills, eq(bills.id, statements.billId))
    .where(inArray(statements.status, ["UNPAID", "OVERDUE"]))
    .orderBy(asc(statements.dueAt), asc(statements.id))
    .all();
  const summaries = paymentSummaries(db, rows.map((r) => r.statement.id));
  const onTheWay = statementsOnTheWay(db);

  return [...Map.groupBy(rows, (r) => r.user.id).values()]
    .map((own): Debtor => {
      const { user } = own[0];
      const list = own
        .map(({ statement: s, revision }): OwedStatement => ({
          id: s.id,
          title: statementTitle(s),
          reference: s.reference,
          status: effectiveStatus(s, now),
          isBill: s.billId !== null,
          subscriptionName: s.subscriptionName,
          periodLabel: periodLabel(s.period),
          currency: s.currency,
          amountMinor: s.amountMinor,
          outstandingMinor: s.outstandingMinor,
          receivedMinor: summaries.get(s.id)?.receivedMinor ?? 0,
          dueAt: s.dueAt,
          edited: (revision ?? 0) > 0,
          // An ambag share's private link works without signing in; a monthly statement needs the account.
          link: `${appUrl}${s.billId ? shareLinkPath(s, secret) : `/statements/${s.id}`}`,
          lastEmailedAt: s.lastEmailedAt,
          lastMessagedAt: s.lastMessagedAt,
          emailOnTheWay: onTheWay.has(s.id),
        }))
        .sort((a, b) => Number(b.status === "OVERDUE") - Number(a.status === "OVERDUE"));
      return {
        userId: user.id,
        name: user.name?.trim() || user.email,
        email: isPlaceholderEmail(user.email) ? null : user.email,
        isGuest: user.isGuest,
        isActive: user.isActive,
        currency: list[0].currency,
        totalMinor: list.reduce((sum, s) => sum + s.outstandingMinor, 0),
        count: list.length,
        overdueCount: list.filter((s) => s.status === "OVERDUE").length,
        lastEmailedAt: latest(list.map((s) => s.lastEmailedAt)),
        lastMessagedAt: latest(list.map((s) => s.lastMessagedAt)),
        emailOnTheWay: list.some((s) => s.emailOnTheWay),
        statements: list,
      };
    })
    .sort((a, b) => Number(b.overdueCount > 0) - Number(a.overdueCount > 0) || a.name.localeCompare(b.name));
}
