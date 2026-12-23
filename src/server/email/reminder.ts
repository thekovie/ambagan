import { eq } from "drizzle-orm";
import { formatMinor } from "@/lib/money";
import { effectiveStatus } from "@/lib/statement-view";
import type { Db } from "@/server/db/client";
import { users } from "@/server/db/schema";
import { shareLinkPath } from "@/server/share/token";
import type { NotificationPayload } from "./notification-copy";
import { owedPayload } from "./notify";
import type { QueuedEmail } from "./queue";
import { owedOnReminder } from "./relevance";

/**
 * A REMINDER row holds only statement ids. What it says, and a guest's private links, are made here as it is sent,
 * from what is still owed. `listed` is what the message asked money for.
 */
export function reminderMail(db: Db, email: QueuedEmail, secret?: string): { payload: NotificationPayload; listed: string[] } {
  const person = db.select({ name: users.name, isGuest: users.isGuest }).from(users).where(eq(users.id, email.userId!)).get();
  const now = new Date();
  const owed = owedOnReminder(db, email)
    .map((statement) => ({ statement, overdue: effectiveStatus(statement, now) === "OVERDUE" }))
    .sort((a, b) => Number(b.overdue) - Number(a.overdue) || a.statement.dueAt.getTime() - b.statement.dueAt.getTime());
  const lines = owed.map(({ statement, overdue }) => ({
    ...owedPayload(statement),
    path: person?.isGuest && statement.billId ? shareLinkPath(statement, secret) : `/statements/${statement.id}`,
    ...(overdue ? { overdue: "1" } : {}),
  }));
  const total = owed.reduce((sum, { statement }) => sum + statement.outstandingMinor, 0);
  return {
    payload: {
      name: person?.name ?? "",
      amount: owed.length ? formatMinor(total, owed[0].statement.currency) : undefined,
      lines,
      ...(person?.isGuest ? { guest: "1" } : {}),
    } as NotificationPayload,
    listed: owed.map(({ statement }) => statement.id),
  };
}
