import { sql } from "drizzle-orm";
import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

import {
  EMAIL_STATUSES,
  EMAIL_TYPES,
  JOB_STATUSES,
  PAYMENT_SOURCES,
  PAYMENT_STATUSES,
  ROLES,
  STATEMENT_STATUSES,
  SUBSCRIPTION_KINDS,
} from "@/lib/enums";
import { SPLIT_METHODS, type SplitInput, type SplitResult } from "@/lib/split";

export * from "@/lib/enums";

const id = () => text("id").primaryKey().$defaultFn(() => crypto.randomUUID());
const createdAt = () =>
  integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`);

// ---- Users & Auth.js tables (shape required by @auth/drizzle-adapter) ----

export const users = sqliteTable("user", {
  id: id(),
  name: text("name"),
  email: text("email").notNull().unique(),
  emailVerified: integer("emailVerified", { mode: "timestamp_ms" }),
  image: text("image"),
  role: text("role", { enum: ROLES }).notNull().default("MEMBER"),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  /** A friend without an account who pays through a private link. Never signs in; promoted to a member by an invitation. */
  isGuest: integer("is_guest", { mode: "boolean" }).notNull().default(false),
  createdAt: createdAt(),
});

export const accounts = sqliteTable(
  "account",
  {
    userId: text("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    provider: text("provider").notNull(),
    providerAccountId: text("providerAccountId").notNull(),
    refresh_token: text("refresh_token"),
    access_token: text("access_token"),
    expires_at: integer("expires_at"),
    token_type: text("token_type"),
    scope: text("scope"),
    id_token: text("id_token"),
    session_state: text("session_state"),
  },
  (t) => [primaryKey({ columns: [t.provider, t.providerAccountId] })],
);

export const sessions = sqliteTable("session", {
  sessionToken: text("sessionToken").primaryKey(),
  userId: text("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  expires: integer("expires", { mode: "timestamp_ms" }).notNull(),
});

export const verificationTokens = sqliteTable(
  "verificationToken",
  {
    identifier: text("identifier").notNull(),
    token: text("token").notNull(),
    expires: integer("expires", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.identifier, t.token] })],
);

/**
 * Emailed six-digit sign-in codes. Only a keyed hash is stored. A row is never deleted when replaced (`invalidated_at`),
 * so failed attempts still add up per address across resends. Rows exist for unknown addresses too (no enumeration).
 */
export const loginCodes = sqliteTable(
  "login_code",
  {
    id: id(),
    email: text("email").notNull(),
    codeHash: text("code_hash").notNull(),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
    attempts: integer("attempts").notNull().default(0),
    consumedAt: integer("consumed_at", { mode: "timestamp_ms" }),
    invalidatedAt: integer("invalidated_at", { mode: "timestamp_ms" }),
    createdAt: createdAt(),
  },
  (t) => [index("login_code_email_created_idx").on(t.email, t.createdAt)],
);

/** Admin-issued invitation. Only the SHA-256 of the token is stored. */
export const invitations = sqliteTable(
  "invitation",
  {
    id: id(),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    invitedBy: text("invited_by").references(() => users.id, { onDelete: "set null" }),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
    acceptedAt: integer("accepted_at", { mode: "timestamp_ms" }),
    createdAt: createdAt(),
  },
  (t) => [index("invitation_user_idx").on(t.userId)],
);

/** Other names a person goes by, used to match pasted bills. One `alias_key` (see `nameKey`) means one person. */
export const userAlias = sqliteTable(
  "user_alias",
  {
    id: id(),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    alias: text("alias").notNull(),
    aliasKey: text("alias_key").notNull().unique(),
    createdAt: createdAt(),
  },
  (t) => [index("user_alias_user_idx").on(t.userId)],
);

// ---- Billing ----

export const subscriptions = sqliteTable("subscription", {
  id: id(),
  name: text("name").notNull(),
  /** Prefix for statement references, e.g. SPOT -> SPOT-202610-A1B2C3. */
  refPrefix: text("ref_prefix").notNull().unique(),
  /** Current fee in minor units (centavos). Statements snapshot this at issue time. */
  feeMinor: integer("fee_minor").notNull(),
  currency: text("currency").notNull().default("PHP"),
  /** Day of month statements are issued / due (Asia/Manila). */
  issueDay: integer("issue_day").notNull().default(1),
  dueDay: integer("due_day").notNull().default(10),
  paymentInstructions: text("payment_instructions"),
  /** Late penalty: this many centavos for every `penaltyEveryDays` days a statement is late. 0 = no penalty. */
  penaltyMinor: integer("penalty_minor").notNull().default(0),
  penaltyEveryDays: integer("penalty_every_days").notNull().default(1),
  /** The most one late statement can be penalised, in centavos; null = no limit. */
  penaltyCapMinor: integer("penalty_cap_minor"),
  /** When the penalty was switched on: only statements due after this can be penalised (nothing is charged retroactively). */
  penaltySince: integer("penalty_since", { mode: "timestamp_ms" }),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  /** The one hidden ONE_OFF plan holds every ambag bill's statements; it never has members and is never generated for. */
  kind: text("kind", { enum: SUBSCRIPTION_KINDS }).notNull().default("RECURRING"),
  /** JSON array of payment method ids members may pay to; null = every active method. */
  allowedMethodIds: text("allowed_method_ids"),
  createdAt: createdAt(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

export const memberships = sqliteTable(
  "membership",
  {
    id: id(),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
    subscriptionId: text("subscription_id").notNull().references(() => subscriptions.id, { onDelete: "restrict" }),
    isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
    /** First billing period (YYYY-MM) this membership is charged for. */
    startPeriod: text("start_period").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("membership_user_sub_uq").on(t.userId, t.subscriptionId)],
);

/** A one-off split bill ("ambag"): what was paid, how it was split, and who it was split between (via its statements). */
export const bills = sqliteTable("bill", {
  /** Generated by the browser when the form opens, so the live preview and the saved amounts share one rounding seed. */
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  note: text("note"),
  totalMinor: integer("total_minor").notNull(),
  currency: text("currency").notNull().default("PHP"),
  splitMethod: text("split_method", { enum: SPLIT_METHODS }).notNull(),
  /** What the admin entered, and the computed result: stored so what a friend sees never changes if rounding rules do. */
  splitInput: text("split_input", { mode: "json" }).$type<SplitInput>().notNull(),
  splitResult: text("split_result", { mode: "json" }).$type<SplitResult>().notNull(),
  engineVersion: integer("engine_version").notNull().default(1),
  dueAt: integer("due_at", { mode: "timestamp_ms" }).notNull(),
  createdBy: text("created_by").notNull().references(() => users.id, { onDelete: "restrict" }),
  createdAt: createdAt(),
  cancelledAt: integer("cancelled_at", { mode: "timestamp_ms" }),
  /** JSON array of payment method ids members may pay to; null = every active method. */
  allowedMethodIds: text("allowed_method_ids"),
  /** Bumped by every edit, so a payment form opened before an edit can be refused. */
  revision: integer("revision").notNull().default(0),
  /** The edit lock: who is editing and until when (it expires if the tab is closed). */
  editingUntil: integer("editing_until", { mode: "timestamp_ms" }),
  editingBy: text("editing_by"),
});

export const statements = sqliteTable(
  "statement",
  {
    id: id(),
    reference: text("reference").notNull().unique(),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
    subscriptionId: text("subscription_id").notNull().references(() => subscriptions.id, { onDelete: "restrict" }),
    /** Billing cycle as YYYY-MM. */
    period: text("period").notNull(),
    /** Snapshots: later fee/name changes never alter issued statements. */
    subscriptionName: text("subscription_name").notNull(),
    /** The total to pay: the plan's fee plus `penaltyMinor`. */
    amountMinor: integer("amount_minor").notNull(),
    /** The part of `amountMinor` that is late penalties carried over from earlier statements. */
    penaltyMinor: integer("penalty_minor").notNull().default(0),
    outstandingMinor: integer("outstanding_minor").notNull(),
    currency: text("currency").notNull(),
    issuedAt: integer("issued_at", { mode: "timestamp_ms" }).notNull(),
    dueAt: integer("due_at", { mode: "timestamp_ms" }).notNull(),
    status: text("status", { enum: STATEMENT_STATUSES }).notNull().default("UNPAID"),
    cancelledAt: integer("cancelled_at", { mode: "timestamp_ms" }),
    cancelReason: text("cancel_reason"),
    /** Set for a statement that is someone's share of an ambag bill; null for a plan's monthly statement. */
    billId: text("bill_id").references(() => bills.id, { onDelete: "restrict" }),
    /** Bumped to retire a private share link; part of what the link's signature covers. */
    linkVersion: integer("link_version").notNull().default(0),
    /** When an email asking for this money was last accepted by the mail server, and when a message about it was last copied or shared. */
    lastEmailedAt: integer("last_emailed_at", { mode: "timestamp_ms" }),
    lastMessagedAt: integer("last_messaged_at", { mode: "timestamp_ms" }),
    createdAt: createdAt(),
  },
  (t) => [
    // Monthly statements: one per member, plan and cycle. (Partial, so bill statements can share a month freely.)
    uniqueIndex("statement_cycle_uq").on(t.userId, t.subscriptionId, t.period).where(sql`${t.billId} is null`),
    // Ambag statements: one per person per bill.
    uniqueIndex("statement_bill_user_uq").on(t.userId, t.billId).where(sql`${t.billId} is not null`),
    index("statement_status_due_idx").on(t.status, t.dueAt),
    index("statement_user_idx").on(t.userId, t.period),
  ],
);

/**
 * The late penalty of one monthly statement. It builds up while the statement is late; when the member's next
 * monthly statement is issued it is carried onto it (`appliedToStatementId`), after which its amount is frozen.
 * The admin can waive it (`waivedAt`) instead.
 */
export const penalties = sqliteTable(
  "penalty",
  {
    id: id(),
    /** The late statement it comes from: at most one penalty per statement. */
    statementId: text("statement_id").notNull().unique().references(() => statements.id, { onDelete: "restrict" }),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
    amountMinor: integer("amount_minor").notNull(),
    /** How many days were counted as late (days spent waiting on a declined report are not). */
    lateDays: integer("late_days").notNull(),
    /** The statement that carries it now; null while it is still building up. */
    appliedToStatementId: text("applied_to_statement_id").references(() => statements.id, { onDelete: "restrict" }),
    waivedAt: integer("waived_at", { mode: "timestamp_ms" }),
    createdAt: createdAt(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => [index("penalty_user_idx").on(t.userId)],
);

// ---- Payments ----

export const paymentMethods = sqliteTable("payment_method", {
  id: id(),
  /** Legacy tag: older installs seeded GCASH/MAYA/MARIBANK. Methods the admin adds are "CUSTOM"; nothing depends on it. */
  kind: text("kind").notNull().default("CUSTOM"),
  label: text("label").notNull(),
  accountName: text("account_name"),
  accountNumber: text("account_number"),
  /** Filename inside the persistent assets dir; served only through an authorized route. */
  qrFile: text("qr_file"),
  qrMime: text("qr_mime"),
  instructions: text("instructions"),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
});

export const payments = sqliteTable(
  "payment",
  {
    id: id(),
    statementId: text("statement_id").notNull().references(() => statements.id, { onDelete: "restrict" }),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
    /** Where the money was sent (our account) vs. the app it was sent from — stored separately. Null when not known. */
    destinationMethodId: text("destination_method_id").references(() => paymentMethods.id, { onDelete: "restrict" }),
    sendingApp: text("sending_app"),
    /** What actually arrived; 0 on a row that only records a waiver. */
    amountMinor: integer("amount_minor").notNull(),
    transactionRef: text("transaction_ref"),
    /** Uppercased, alphanumeric-only copy used for duplicate detection. Null, never "", when there is no reference. */
    transactionRefNorm: text("transaction_ref_norm"),
    transactionDate: integer("transaction_date", { mode: "timestamp_ms" }),
    notes: text("notes"),
    status: text("status", { enum: PAYMENT_STATUSES }).notNull().default("PENDING"),
    submittedAt: integer("submitted_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    reviewedBy: text("reviewed_by").references(() => users.id, { onDelete: "set null" }),
    reviewedAt: integer("reviewed_at", { mode: "timestamp_ms" }),
    declineReason: text("decline_reason"),
    /** Why an admin waived the rest, or accepted more than was owed. */
    adjustmentNote: text("adjustment_note"),
    source: text("source", { enum: PAYMENT_SOURCES }).notNull().default("MEMBER"),
    /** The part of the statement this row forgave: never money received. */
    waivedMinor: integer("waived_minor").notNull().default(0),
    /** What the member said they sent, kept when the admin corrected the amount. */
    reportedMinor: integer("reported_minor"),
    /** Someone else who paid on this person's behalf. Admins only. */
    payerName: text("payer_name"),
    reversedAt: integer("reversed_at", { mode: "timestamp_ms" }),
    reversedBy: text("reversed_by").references(() => users.id, { onDelete: "set null" }),
    reversalReason: text("reversal_reason"),
  },
  (t) => [
    index("payment_statement_idx").on(t.statementId),
    index("payment_ref_idx").on(t.transactionRefNorm),
    index("payment_status_idx").on(t.status, t.submittedAt),
    // Enforced by the database, not just the service, so a double-click or a race can't slip through:
    // a statement has at most one payment waiting for the admin...
    uniqueIndex("payment_one_pending_per_statement").on(t.statementId).where(sql`${t.status} = 'PENDING'`),
    // ...and a transaction reference can be in use only once. Declined and reversed payments release their
    // reference so it can be submitted or recorded again.
    uniqueIndex("payment_reference_in_use").on(t.transactionRefNorm).where(sql`${t.status} NOT IN ('DECLINED','REVERSED')`),
  ],
);

// ---- Notifications, audit, jobs, settings ----

export const emailLogs = sqliteTable(
  "email_log",
  {
    id: id(),
    type: text("type", { enum: EMAIL_TYPES }).notNull(),
    toEmail: text("to_email").notNull(),
    userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
    statementId: text("statement_id").references(() => statements.id, { onDelete: "set null" }),
    subject: text("subject").notNull(),
    /** JSON props for the template; rendered at send time. */
    payload: text("payload").notNull().default("{}"),
    /** Prevents duplicate queueing, e.g. "DUE_TODAY:<statementId>". */
    dedupeKey: text("dedupe_key").notNull().unique(),
    status: text("status", { enum: EMAIL_STATUSES }).notNull().default("PENDING"),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    nextAttemptAt: integer("next_attempt_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    sentAt: integer("sent_at", { mode: "timestamp_ms" }),
    createdAt: createdAt(),
  },
  (t) => [index("email_queue_idx").on(t.status, t.nextAttemptAt)],
);

export const auditLogs = sqliteTable(
  "audit_log",
  {
    id: id(),
    actorId: text("actor_id").references(() => users.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id"),
    metadata: text("metadata").notNull().default("{}"),
    createdAt: createdAt(),
  },
  (t) => [index("audit_entity_idx").on(t.entityType, t.entityId), index("audit_created_idx").on(t.createdAt)],
);

export const jobRuns = sqliteTable(
  "job_run",
  {
    id: id(),
    job: text("job").notNull(),
    trigger: text("trigger", { enum: ["SCHEDULED", "MANUAL"] }).notNull(),
    status: text("status", { enum: JOB_STATUSES }).notNull().default("RUNNING"),
    startedAt: integer("started_at", { mode: "timestamp_ms" }).notNull(),
    finishedAt: integer("finished_at", { mode: "timestamp_ms" }),
    summary: text("summary").notNull().default("{}"),
    error: text("error"),
  },
  (t) => [index("job_run_idx").on(t.job, t.startedAt)],
);

export const settings = sqliteTable("setting", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});
