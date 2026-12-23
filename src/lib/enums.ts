/** Enum values shared by app code, zod schemas and the DB. Pure module: safe for client bundles. */
export const ROLES = ["MEMBER", "ADMIN"] as const;
export const STATEMENT_STATUSES = ["UNPAID", "UNDER_VERIFICATION", "PAID", "OVERDUE", "CANCELLED"] as const;
/** RECURRING = a monthly plan members join. ONE_OFF = the single hidden plan every ambag bill's statements point to. */
export const SUBSCRIPTION_KINDS = ["RECURRING", "ONE_OFF"] as const;
export const PAYMENT_STATUSES = ["PENDING", "APPROVED", "DECLINED", "REVERSED"] as const;
/** MEMBER = the person reported it; ADMIN = an admin recorded it (or waived the rest). */
export const PAYMENT_SOURCES = ["MEMBER", "ADMIN"] as const;
export const EMAIL_TYPES = [
  "INVITATION",
  "LOGIN",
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
] as const;
/** The emails that ask for money: they count towards "last emailed" and the wait between reminders. */
export const ASKING_EMAIL_TYPES = ["SOA_GENERATED", "DUE_TOMORROW", "DUE_TODAY", "OVERDUE", "BILL_UPDATED", "REMINDER"] as const satisfies readonly (typeof EMAIL_TYPES)[number][];
// SENT = accepted by SMTP; we never claim DELIVERED (no delivery receipts).
// SKIPPED = no longer worth sending by the time it came up (paid meanwhile, member deactivated): never sent.
export const EMAIL_STATUSES = ["PENDING", "SENDING", "SENT", "FAILED", "SKIPPED"] as const;
export const JOB_STATUSES = ["RUNNING", "SUCCEEDED", "FAILED"] as const;

export type Role = (typeof ROLES)[number];
export type StatementStatus = (typeof STATEMENT_STATUSES)[number];
export type SubscriptionKind = (typeof SUBSCRIPTION_KINDS)[number];
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];
export type PaymentSource = (typeof PAYMENT_SOURCES)[number];
export type EmailType = (typeof EMAIL_TYPES)[number];
export type EmailStatus = (typeof EMAIL_STATUSES)[number];
