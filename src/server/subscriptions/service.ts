import { cleanDisplayName } from "@/lib/names";
import { and, asc, count, eq } from "drizzle-orm";
import { recordAudit } from "@/server/audit";
import type { Db } from "@/server/db/client";
import { memberships, subscriptions } from "@/server/db/schema";
import { normalizeAllowedIds } from "@/server/payments/methods";
import type { SubscriptionInput, SubscriptionUpdate } from "./form";

type SubscriptionRow = typeof subscriptions.$inferSelect;

const asDb = (tx: unknown) => tx as Db;

/** First run only: the initial Spotify plan from the brief. Never overwrites admin edits. */
export function seedDefaultSubscription(db: Db): void {
  if (db.select({ id: subscriptions.id }).from(subscriptions).limit(1).get()) return;
  db.insert(subscriptions)
    .values({ name: "Spotify", refPrefix: "SPOT", feeMinor: 5000, currency: "PHP", issueDay: 1, dueDay: 10 })
    // Two processes opening a fresh DB at once: the loser simply does nothing.
    .onConflictDoNothing()
    .run();
}

export type CreateSubscriptionResult =
  | { ok: true; subscription: SubscriptionRow }
  | { ok: false; error: "PREFIX_TAKEN" | "NO_METHOD" };

/** The reference prefix kept for ambag (one-off bill) statements: no monthly plan can claim it. */
export const ONE_OFF_PREFIX = "AMBAG";

export function createSubscription(db: Db, input: SubscriptionInput, actorId: string): CreateSubscriptionResult {
  return db.transaction((tx): CreateSubscriptionResult => {
    const t = asDb(tx);
    if (input.refPrefix.toUpperCase() === ONE_OFF_PREFIX) return { ok: false, error: "PREFIX_TAKEN" };
    if (t.select({ id: subscriptions.id }).from(subscriptions).where(eq(subscriptions.refPrefix, input.refPrefix)).get()) {
      return { ok: false, error: "PREFIX_TAKEN" };
    }
    const { methodIds, ...plan } = input;
    const methods = methodIds ? normalizeAllowedIds(t, methodIds) : { ok: true as const, value: null };
    if (!methods.ok) return { ok: false, error: "NO_METHOD" };
    const subscription = t
      .insert(subscriptions)
      .values({ ...plan, allowedMethodIds: methods.value, name: cleanDisplayName(input.name), penaltySince: input.penaltyMinor > 0 ? new Date() : null })
      .returning()
      .get();
    recordAudit(t, {
      actorId,
      action: "subscription.created",
      entityType: "subscription",
      entityId: subscription.id,
      metadata: { name: input.name, feeMinor: input.feeMinor },
    });
    return { ok: true, subscription };
  });
}

export type UpdateSubscriptionResult = { ok: true } | { ok: false; error: "NOT_FOUND" | "NO_METHOD" };

const EDITABLE = ["name", "feeMinor", "issueDay", "dueDay", "paymentInstructions", "isActive", "penaltyMinor", "penaltyEveryDays", "penaltyCapMinor"] as const;

/**
 * Edits the plan. Issued statements carry their own snapshot of name, amount and currency,
 * so a new fee only applies to statements generated afterwards.
 */
export function updateSubscription(
  db: Db,
  id: string,
  input: SubscriptionUpdate,
  actorId: string,
): UpdateSubscriptionResult {
  return db.transaction((tx): UpdateSubscriptionResult => {
    const t = asDb(tx);
    // The hidden one-off plan behind ambag bills is not a plan anyone can edit.
    const current = t.select().from(subscriptions).where(and(eq(subscriptions.id, id), eq(subscriptions.kind, "RECURRING"))).get();
    if (!current) return { ok: false, error: "NOT_FOUND" };

    const methods = input.methodIds ? normalizeAllowedIds(t, input.methodIds) : { ok: true as const, value: current.allowedMethodIds };
    if (!methods.ok) return { ok: false, error: "NO_METHOD" };

    const changes: Record<string, { from: unknown; to: unknown }> = {};
    for (const key of EDITABLE) if (current[key] !== input[key]) changes[key] = { from: current[key], to: input[key] };
    if (current.allowedMethodIds !== methods.value) changes.allowedMethodIds = { from: current.allowedMethodIds, to: methods.value };
    if (Object.keys(changes).length === 0) return { ok: true };

    // Explicit fields (not `...input`): the refPrefix, or anything else extra at runtime, can never be written.
    t.update(subscriptions)
      .set({
        name: cleanDisplayName(input.name),
        feeMinor: input.feeMinor,
        issueDay: input.issueDay,
        dueDay: input.dueDay,
        paymentInstructions: input.paymentInstructions,
        isActive: input.isActive,
        penaltyMinor: input.penaltyMinor,
        penaltyEveryDays: input.penaltyEveryDays,
        penaltyCapMinor: input.penaltyCapMinor,
        allowedMethodIds: methods.value,
        // Switching a penalty on starts its clock now: statements already due are never penalised retroactively.
        // Switching it off leaves the date, so a quick off-and-on does not forgive the gap.
        ...(input.penaltyMinor > 0 && current.penaltyMinor === 0 ? { penaltySince: new Date() } : {}),
        updatedAt: new Date(),
      })
      .where(eq(subscriptions.id, id))
      .run();
    recordAudit(t, { actorId, action: "subscription.updated", entityType: "subscription", entityId: id, metadata: { changes } });
    return { ok: true };
  });
}

export type SubscriptionListRow = SubscriptionRow & { activeMembers: number };

export function listSubscriptions(db: Db): SubscriptionListRow[] {
  const counts = new Map(
    db
      .select({ subscriptionId: memberships.subscriptionId, n: count() })
      .from(memberships)
      .where(eq(memberships.isActive, true))
      .groupBy(memberships.subscriptionId)
      .all()
      .map((r) => [r.subscriptionId, r.n]),
  );
  return db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.kind, "RECURRING"))
    .orderBy(asc(subscriptions.createdAt))
    .all()
    .map((sub) => ({ ...sub, activeMembers: counts.get(sub.id) ?? 0 }));
}
