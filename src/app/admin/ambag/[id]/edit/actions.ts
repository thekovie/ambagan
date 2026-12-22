"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { actionFailure } from "@/server/action-failure";
import { requireAdmin } from "@/server/auth/session";
import { claimEditLock, releaseEditLock, updateBill } from "@/server/bills";
import { getDb } from "@/server/db/client";
import { kickEmailQueue } from "@/server/email/worker";
import { parseMethodIds, parseRevision } from "@/server/payments/form-data";
import { BILL_FIELD_ERRORS } from "@/server/bills/field-errors";
import type { CreateBillState } from "../../actions";

const UPDATE_ERRORS = {
  ...BILL_FIELD_ERRORS,
  FORBIDDEN: "Only an admin can edit an ambag.",
  NOT_FOUND: "That ambag no longer exists.",
  STALE_REVISION: "This ambag was changed somewhere else. Reload the page to see the latest, then make your changes again.",
  LOCKED_BY_OTHER: "Someone else is editing this ambag right now. Try again in a few minutes.",
} as const;

/** Saves an edited ambag. State stays on every error, because the form is still on screen. */
export async function updateBillAction(_prev: CreateBillState, formData: FormData): Promise<CreateBillState> {
  const admin = await requireAdmin();

  let split: unknown;
  try {
    split = JSON.parse(String(formData.get("split") ?? ""));
  } catch {
    return { error: "Something went wrong with the split. Refresh the page and try again." };
  }

  const billId = String(formData.get("billId") ?? "");
  // A save without the revision the page was opened at can't be checked, so it is refused like a stale one.
  const expectedRevision = parseRevision(formData);
  if (expectedRevision === null) return { error: UPDATE_ERRORS.STALE_REVISION };
  try {
    const result = updateBill(getDb(), {
      billId,
      title: String(formData.get("title") ?? ""),
      note: String(formData.get("note") ?? ""),
      dueDate: String(formData.get("dueDate") ?? ""),
      split,
      allowedMethodIds: parseMethodIds(formData),
      expectedRevision,
      actorId: admin.id,
    });
    if (!result.ok) {
      if (result.error === "SPLIT_INVALID") return { error: result.issues[0]?.message ?? "Check the split.", issues: result.issues };
      if (result.error === "HAS_MONEY") return { error: "Someone has already paid into this. Undo their payment first." };
      if (result.error === "PAYMENT_ARRIVED") return { error: `${result.name} just reported a payment, so this can't be changed now.` };
      return { error: UPDATE_ERRORS[result.error] };
    }

    kickEmailQueue();
    revalidatePath("/admin", "layout");
    redirect(`/admin/ambag/${billId}?updated=1`);
  } catch (e) {
    return actionFailure("updateBill", e);
  }
}

export type LockState = { ok: true; revision: number } | { ok: false; message: string };

/** Takes or renews the edit lock; the edit page calls it when it opens and every minute while visible. */
export async function claimEditLockAction(billId: string): Promise<LockState> {
  const admin = await requireAdmin();
  try {
    const result = claimEditLock(getDb(), { billId, actorId: admin.id });
    if (result.ok) return result;
    if (result.error === "HAS_MONEY") return { ok: false, message: "Someone has already paid into this. Undo their payment first." };
    if (result.error === "PAYMENT_ARRIVED") return { ok: false, message: `${result.name} reported a payment, so this can't be edited.` };
    if (result.error === "LOCKED_BY_OTHER") return { ok: false, message: `${result.name} is editing this ambag right now.` };
    return { ok: false, message: result.error === "BILL_CANCELLED" ? BILL_FIELD_ERRORS.BILL_CANCELLED : "You can't edit this ambag." };
  } catch (e) {
    return { ok: false, message: actionFailure("claimEditLock", e).error };
  }
}

/** Lets the lock go when the admin leaves the edit page without saving. */
export async function releaseEditLockAction(billId: string): Promise<void> {
  const admin = await requireAdmin();
  releaseEditLock(getDb(), { billId, actorId: admin.id });
}
