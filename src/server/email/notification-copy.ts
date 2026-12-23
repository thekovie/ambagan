import type { EmailType } from "@/lib/enums";

/** Everything the app sends through the queue. Sign-in and invitation mail is sent directly instead. */
export const NOTIFICATION_TYPES = [
  "SOA_GENERATED",
  "DUE_TOMORROW",
  "DUE_TODAY",
  "OVERDUE",
  "PAYMENT_RECEIVED",
  "ADMIN_VERIFY_REQUEST",
  "PAYMENT_APPROVED",
  "PAYMENT_DECLINED",
  "PAYMENT_REVERSED",
  "ADMIN_DUPLICATE_ATTEMPT",
  "PAYMENT_DETAILS_CHANGED",
  "BILL_UPDATED",
  "REMINDER",
  "TEST",
] as const satisfies readonly EmailType[];

export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/** Pre-formatted display strings, stored as JSON on the queue row and rendered when the message is sent. */
export interface NotificationPayload {
  /** Recipient's display name; empty when they have none. */
  name: string;
  subscription?: string;
  /** "October 2026"; empty for an ambag, which has a title instead of a month. */
  period?: string;
  /** "1" when the statement is someone's share of an ambag bill. */
  isBill?: string;
  /** "₱75.50" */
  amount?: string;
  /** "₱20.00": the part of the amount that is late fees carried over from earlier months. */
  penalty?: string;
  /** Set when the statement is partly paid: the full amount, `amount` being what is left of it. */
  total?: string;
  /** After approving or reversing: what the statement still owes. */
  stillDue?: string;
  /** What the admin waived. On a reversal, set only when a waiver was undone rather than a payment. */
  waived?: string;
  dueDate?: string;
  /** Statement reference. */
  reference?: string;
  /** App-relative link target, joined to APP_URL when rendered. */
  path?: string;
  /** "1" when the reader has no account: the worker replaces `path` with their private link at send time. */
  shareLink?: string;
  /** Admin mails: who reported the payment. */
  memberName?: string;
  /** Admin mails: which of our accounts they say they paid. */
  destination?: string;
  transactionRef?: string;
  /** Decline or reversal reason. */
  reason?: string;
  /** Duplicate attempt: the member who reported the reference first. */
  otherMemberName?: string;
  /** Duplicate attempt: "1" when an admin recorded that payment, so the other member reported nothing. */
  recordedByAdmin?: string;
  /** Details change: what changed ("account number and QR code"), never the new values. */
  changed?: string;
  /** Details change: who changed it. */
  actorName?: string;
  /** REMINDER as queued: the statement ids, comma separated. */
  statementIds?: string;
  /** REMINDER as sent: one per statement still owed, `amount` above being their total. Never stored. */
  lines?: StatementFacts[];
  /** REMINDER as sent: "1" for a reader with no account, whose lines each carry their own link. */
  guest?: string;
}

/** One statement's share of a REMINDER. */
export type StatementFacts = Pick<NotificationPayload, "subscription" | "period" | "isBill" | "amount" | "total" | "penalty" | "dueDate" | "reference" | "path"> & {
  overdue?: string;
};

export interface NotificationCopy {
  subject: string;
  heading: string;
  body: string[];
  facts: [label: string, value: string][];
  cta?: { label: string; path: string };
  links?: { label: string; path: string }[];
}

const subjectLine = (p: StatementFacts) => [p.subscription, p.period].filter(Boolean).join(" ");

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** "₱75.50", or "₱200.00 left of ₱500.00" once partly paid. */
const owed = (p: StatementFacts) => (p.total ? `${p.amount} left of ${p.total}` : `${p.amount}`);

/** "your Spotify October 2026 share of ₱75.50" for a plan, "your ambag for Dinner (₱300.00)" for a bill. */
const yourShare = (p: StatementFacts) =>
  p.isBill
    ? `your ambag for ${subjectLine(p)} (${owed(p)})`
    : p.total
      ? `your ${subjectLine(p)} share (${owed(p)})`
      : `your ${subjectLine(p)} share of ${p.amount}`;

function factsOf(p: StatementFacts): [string, string][] {
  const rows: [string, string | undefined][] = [
    [p.isBill ? "Ambag" : "Plan", p.subscription],
    ["Month", p.period],
    ["Late fees (earlier months)", p.penalty],
    ["Amount", p.total ? owed(p) : p.amount],
    ["Due", p.dueDate],
    ["Statement", p.reference],
  ];
  return rows.filter((row): row is [string, string] => Boolean(row[1]));
}

const REPORT_HINT = "Paid already? Report it so the admin can check and mark it done.";

/** One line left reads like a single reminder; several are listed, a guest's each with its own link. */
function reminderCopy(p: NotificationPayload): NotificationCopy {
  const lines = p.lines ?? [];
  const base = { subject: "Still to pay on Ambagan", heading: "Still to pay" };
  const when = (line: StatementFacts) => `${line.overdue ? "was due" : "due"} ${line.dueDate}`;
  if (lines.length === 1) {
    const [line] = lines;
    return {
      ...base,
      body: [`${capitalize(yourShare(line))} ${line.overdue ? "was" : "is"} due ${line.dueDate}.`, ...(line.overdue ? [REPORT_HINT] : [])],
      facts: factsOf(line),
      cta: { label: line.overdue ? "Pay or report it" : "Pay now", path: line.path ?? "/dashboard" },
    };
  }
  const body = [lines.length ? `You still have ${p.amount} to pay on Ambagan.` : "You still have something to pay on Ambagan."];
  const label = (line: StatementFacts) => `${owed(line)}, ${when(line)}`;
  if (p.guest) {
    return { ...base, body, facts: [], links: lines.map((line) => ({ label: `${subjectLine(line)}: ${label(line)}`, path: line.path ?? "" })) };
  }
  return { ...base, body, facts: lines.map((line) => [subjectLine(line), label(line)]), cta: { label: "See what you owe", path: "/dashboard" } };
}

/** The words for every notification. Plain strings only: the renderer is responsible for escaping. */
export function copyFor(type: NotificationType, p: NotificationPayload): NotificationCopy {
  const what = subjectLine(p);
  const statementPath = p.path ?? "/statements";
  const facts = factsOf(p);

  switch (type) {
    case "SOA_GENERATED":
      if (p.isBill) {
        return {
          subject: `Your ambag for ${p.subscription}: ${owed(p)}`,
          heading: "Your ambag is ready",
          body: [p.total ? `You have ${owed(p)} for ${p.subscription}, due ${p.dueDate}.` : `Your share of ${p.subscription} is ${p.amount}, due ${p.dueDate}.`],
          facts,
          cta: { label: "See your share", path: statementPath },
        };
      }
      return {
        subject: `Your ${p.subscription} statement for ${p.period}: ${owed(p)}`,
        heading: "Your statement is ready",
        body: [
          p.total
            ? `You have ${owed(p)} for ${p.subscription} ${p.period}, due ${p.dueDate}.`
            : `Your ${p.subscription} share for ${p.period} is ${p.amount}, due ${p.dueDate}.`,
        ],
        facts,
        cta: { label: "View statement", path: statementPath },
      };
    case "DUE_TOMORROW":
      return {
        subject: `Due tomorrow: ${what} (${owed(p)})`,
        heading: "Due tomorrow",
        body: [`A friendly nudge: ${yourShare(p)} is due tomorrow, ${p.dueDate}.`],
        facts,
        cta: { label: "Pay now", path: statementPath },
      };
    case "DUE_TODAY":
      return {
        subject: `Due today: ${what} (${owed(p)})`,
        heading: "Due today",
        body: [`${capitalize(yourShare(p))} is due today.`],
        facts,
        cta: { label: "Pay now", path: statementPath },
      };
    case "OVERDUE":
      return {
        subject: `Overdue: ${what} (${owed(p)})`,
        heading: "This one is overdue",
        body: [`${capitalize(yourShare(p))} was due ${p.dueDate}.`, REPORT_HINT],
        facts,
        cta: { label: "Pay or report it", path: statementPath },
      };
    case "PAYMENT_RECEIVED":
      return {
        subject: `We got your payment report for ${what}`,
        heading: "Payment reported",
        body: [
          `Thanks! We got your report of ${p.amount} for ${what}.`,
          "The admin will check that the money arrived in the account. We'll email you once it's confirmed.",
        ],
        facts,
        // A guest has no payment history to sign in to: their private link (the only /s/ path) is where they follow it.
        cta: { label: "See payment history", path: p.path?.startsWith("/s/") ? p.path : "/payments" },
      };
    case "ADMIN_VERIFY_REQUEST":
      return {
        subject: `${p.memberName} reported a payment of ${p.amount}`,
        heading: "A payment needs checking",
        body: [
          `${p.memberName} says they paid ${p.amount} for ${what}${p.destination ? ` to your ${p.destination}` : ""}.`,
          `Look for reference ${p.transactionRef} in that account, then approve or decline it. No receipt is kept, so your own account is the evidence.`,
        ],
        facts,
        cta: { label: "Review payment", path: "/admin/payments" },
      };
    case "PAYMENT_APPROVED":
      return {
        subject: `Payment confirmed: ${what}`,
        heading: "Payment confirmed",
        body: [
          p.waived
            ? `Thanks! Your ${what} payment of ${p.amount} is confirmed and the remaining ${p.waived} was waived.`
            : p.stillDue
              ? `Thanks! Your ${what} payment of ${p.amount} is confirmed. ${p.stillDue} is still due.`
              : `Thanks! Your ${what} payment of ${p.amount} is confirmed and the statement is marked paid.`,
        ],
        facts,
        cta: { label: "View statement", path: statementPath },
      };
    case "PAYMENT_DECLINED":
      return {
        subject: `We couldn't confirm your ${what} payment`,
        heading: "We couldn't confirm that payment",
        body: [
          `The admin couldn't confirm your ${p.amount} payment for ${what}.`,
          `Their note: ${p.reason}`,
          "If you did pay, resubmit it with the right details and it'll be checked again.",
        ],
        facts,
        cta: { label: "Resubmit payment", path: statementPath },
      };
    case "PAYMENT_REVERSED":
      if (p.waived) {
        return {
          subject: `${p.stillDue} is due again for ${what}`,
          heading: "A waiver was undone",
          body: [
            `The admin had waived ${p.waived} for ${what}, and has now undone that.`,
            `Their note: ${p.reason}`,
            `${p.stillDue} is now due.`,
          ],
          facts,
          cta: { label: "View statement", path: statementPath },
        };
      }
      return {
        subject: `Your ${what} payment was reversed`,
        heading: "A payment was reversed",
        body: [
          `The admin reversed your ${p.amount} payment for ${what}.`,
          `Their note: ${p.reason}`,
          p.stillDue ? `${p.stillDue} is now due.` : "The statement is still paid in full.",
        ],
        facts,
        cta: { label: "View statement", path: statementPath },
      };
    case "ADMIN_DUPLICATE_ATTEMPT":
      return {
        subject: p.recordedByAdmin
          ? `${p.memberName} tried to report a reference already recorded for ${p.otherMemberName}`
          : `${p.memberName} tried to report a reference already reported by ${p.otherMemberName}`,
        heading: "A reference was reported twice",
        body: [
          p.recordedByAdmin
            ? `${p.memberName} tried to report reference ${p.transactionRef} for ${what}, but an admin had already recorded it as ${p.otherMemberName}'s payment.`
            : `${p.memberName} tried to report reference ${p.transactionRef} for ${what}, but ${p.otherMemberName} had already reported it.`,
          "Only one of them can have sent that payment. When you verify it, check in your own account who it actually came from.",
        ],
        facts,
        cta: { label: "Review payments", path: "/admin/payments" },
      };
    case "PAYMENT_DETAILS_CHANGED":
      return {
        subject: `${p.destination} payment details changed`,
        heading: "Payment details changed",
        body: [
          `The ${p.changed} for ${p.destination} was changed by ${p.actorName}.`,
          "Before you pay next time, check that the details shown in ambagan are right. If you weren't expecting this, tell the group admin.",
        ],
        facts: [],
        cta: { label: "See where to pay", path: "/dashboard" },
      };
    case "BILL_UPDATED":
      return {
        subject: `Your ambag for ${p.subscription} changed: ${p.amount}`,
        heading: "Your ambag was updated",
        body: [`${p.subscription} was edited. Your share is now ${p.amount}, due ${p.dueDate}.`],
        facts,
        cta: { label: "See your share", path: statementPath },
      };
    case "REMINDER":
      return reminderCopy(p);
    case "TEST":
      return {
        subject: "ambagan test email",
        heading: "It works",
        body: ["This is a test message from ambagan. If you can read it, email is set up correctly."],
        facts: [],
      };
  }
}
