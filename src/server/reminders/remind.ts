import { and, eq, inArray } from "drizzle-orm";
import { formatShortDateTime } from "@/lib/dates";
import { isPlaceholderEmail } from "@/lib/guest";
import { effectiveStatus } from "@/lib/statement-view";
import { recordAudit } from "@/server/audit";
import { isActiveAdmin } from "@/server/bills/create";
import type { Db } from "@/server/db/client";
import { statements, users } from "@/server/db/schema";
import { notifyReminder, notifyStatementEvent } from "@/server/email/notify";
import { statementsOnTheWay } from "@/server/email/queue";

/** After an email asking for a share reaches the mail server, the next one by hand waits this long. */
export const REMINDER_WAIT_MS = 24 * 60 * 60 * 1000;

export type RemindOutcome = "SENT" | "TOO_SOON" | "ON_ITS_WAY" | "NOT_OWED" | "NO_EMAIL" | "INACTIVE";

export interface RemindedPerson {
  userId: string;
  /** Null when they have no address. */
  email: string | null;
  outcome: RemindOutcome;
  /** With TOO_SOON: when it can be sent again. */
  retryAt?: Date;
}

export type RemindResult = { ok: true; people: RemindedPerson[] } | { ok: false; error: "FORBIDDEN" | "NOT_FOUND" };

type Statement = typeof statements.$inferSelect;
/** One person and the statements being asked about. */
type Ask = { userId: string; shares: Statement[] };
interface Args {
  actorId: string;
  now?: Date;
}

const OWED = ["UNPAID", "OVERDUE"] as const;
const isOwed = (s: Statement) => s.status === "UNPAID" || s.status === "OVERDUE";

/** One email to one person for these statements of theirs, all still owed. */
function remind(t: Db, userId: string, owed: Statement[], actorId: string, now: Date, onTheWay: Set<string>): RemindedPerson {
  const person = t.select({ email: users.email, isActive: users.isActive }).from(users).where(eq(users.id, userId)).get();
  const email = person && !isPlaceholderEmail(person.email) ? person.email : null;
  const answer = (outcome: RemindOutcome, retryAt?: Date): RemindedPerson => ({ userId, email, outcome, ...(retryAt ? { retryAt } : {}) });
  if (owed.length === 0) return answer("NOT_OWED");
  if (!person?.isActive) return answer("INACTIVE");
  if (!email) return answer("NO_EMAIL");

  const waitEnds = (s: Statement) => (s.lastEmailedAt?.getTime() ?? -Infinity) + REMINDER_WAIT_MS;
  const waiting = owed.filter((s) => !onTheWay.has(s.id) && waitEnds(s) > now.getTime());
  // Nothing new to say only when every line is already covered; otherwise one email lists everything they owe.
  if (owed.every((s) => onTheWay.has(s.id) || waitEnds(s) > now.getTime())) {
    return waiting.length ? answer("TOO_SOON", new Date(Math.min(...waiting.map(waitEnds)))) : answer("ON_ITS_WAY");
  }

  const overdue = (s: Statement) => effectiveStatus(s, now) === "OVERDUE";
  const sorted = [...owed].sort((a, b) => Number(overdue(b)) - Number(overdue(a)) || a.dueAt.getTime() - b.dueAt.getTime());
  const [first] = sorted;
  // Keys carry the moment, never the day: a second reminder the same day is a new email once the wait is over.
  const type = overdue(first) ? "OVERDUE" : first.lastEmailedAt ? null : "SOA_GENERATED";
  const queued =
    sorted.length === 1 && type
      ? notifyStatementEvent(t, { type, statement: first, dedupeKey: `REMIND:${first.id}:${now.getTime()}`, now })
      : notifyReminder(t, { userId, statementIds: sorted.map((s) => s.id), dedupeKey: `REMIND:${userId}:${now.getTime()}`, now });
  if (!queued) throw new Error("The reminder could not be queued");
  for (const s of sorted) recordAudit(t, { actorId, action: "statement.reminded", entityType: "statement", entityId: s.id });
  return answer("SENT");
}

/** Runs `pick` and sends inside one write lock, so two presses can't both pass the wait. */
function send(db: Db, { actorId, now = new Date() }: Args, pick: (t: Db) => Ask[] | null): RemindResult {
  if (!isActiveAdmin(db, actorId)) return { ok: false, error: "FORBIDDEN" };
  return db.transaction((tx): RemindResult => {
    const t = tx as unknown as Db;
    const asks = pick(t);
    if (!asks) return { ok: false, error: "NOT_FOUND" };
    const onTheWay = statementsOnTheWay(t);
    return { ok: true, people: asks.map((ask) => remind(t, ask.userId, ask.shares.filter(isOwed), actorId, now, onTheWay)) };
  }, { behavior: "immediate" });
}

const owedBy = (t: Db, userId: string) => t.select().from(statements).where(and(eq(statements.userId, userId), inArray(statements.status, [...OWED]))).all();

export function remindStatement(db: Db, input: Args & { statementId: string }): RemindResult {
  return send(db, input, (t) => {
    const statement = t.select().from(statements).where(eq(statements.id, input.statementId)).get();
    return statement ? [{ userId: statement.userId, shares: [statement] }] : null;
  });
}

/** Everything one person owes, in one email. */
export function remindPerson(db: Db, input: Args & { userId: string }): RemindResult {
  return send(db, input, (t) => {
    const person = t.select({ id: users.id }).from(users).where(eq(users.id, input.userId)).get();
    return person ? [{ userId: person.id, shares: owedBy(t, person.id) }] : null;
  });
}

/** Each share still owed on one ambag, one email per person. */
export function remindBill(db: Db, input: Args & { billId: string }): RemindResult {
  return send(db, input, (t) => {
    const shares = t.select().from(statements).where(eq(statements.billId, input.billId)).all();
    return shares.length ? shares.filter(isOwed).map((s) => ({ userId: s.userId, shares: [s] })) : null;
  });
}

/** Everyone with something overdue gets one email listing everything they owe. */
export function remindOverdue(db: Db, input: Args): RemindResult {
  const now = input.now ?? new Date();
  return send(db, { ...input, now }, (t) => {
    const all = t.select().from(statements).where(inArray(statements.status, [...OWED])).all();
    const late = new Set(all.filter((s) => effectiveStatus(s, now) === "OVERDUE").map((s) => s.userId));
    return [...late].map((userId) => ({ userId, shares: all.filter((s) => s.userId === userId) }));
  });
}

const PERSON_WORDS: Record<Exclude<RemindOutcome, "SENT" | "TOO_SOON">, string> = {
  ON_ITS_WAY: "An email is already on its way.",
  NOT_OWED: "That share is already settled, so there is nothing to ask for.",
  NO_EMAIL: "They don't have an email yet. Add one, or copy their link instead.",
  INACTIVE: "They're deactivated, so they can't be emailed.",
};

const SKIPPED: Record<Exclude<RemindOutcome, "SENT">, [one: string, many: string]> = {
  TOO_SOON: ["emailed in the last 24 hours", "emailed in the last 24 hours"],
  ON_ITS_WAY: ["has an email on its way", "have an email on its way"],
  NOT_OWED: ["has nothing left to pay", "have nothing left to pay"],
  NO_EMAIL: ["has no email", "have no email"],
  INACTIVE: ["is deactivated", "are deactivated"],
};

/** The answer for a button that asked about one person: `error` when nothing was sent. */
export function remindedOne(person: RemindedPerson): { message?: string; error?: string } {
  if (person.outcome === "SENT") return { message: `Emailed to ${person.email}.` };
  if (person.outcome === "TOO_SOON") {
    return { error: `Emailed in the last 24 hours. You can send again after ${formatShortDateTime(person.retryAt!)}.` };
  }
  return { error: PERSON_WORDS[person.outcome] };
}

/** "Emailed 3. Skipped 2: 1 emailed in the last 24 hours, 1 has no email." */
export function remindedMany(people: RemindedPerson[]): string {
  const sent = people.filter((p) => p.outcome === "SENT").length;
  const reasons = (Object.keys(SKIPPED) as (keyof typeof SKIPPED)[]).flatMap((outcome) => {
    const n = people.filter((p) => p.outcome === outcome).length;
    return n ? [`${n} ${SKIPPED[outcome][n === 1 ? 0 : 1]}`] : [];
  });
  const skipped = people.length - sent;
  return `Emailed ${sent}.${skipped ? ` Skipped ${skipped}: ${reasons.join(", ")}.` : ""}`;
}
