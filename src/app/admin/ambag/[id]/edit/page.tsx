import { inArray } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { draftFromSplitInput } from "@/lib/split";
import { requireAdmin } from "@/server/auth/session";
import { findEditBlocker, getBillDetail, listParticipants, type Participant } from "@/server/bills";
import { manilaDateKey } from "@/server/billing/period";
import { getDb } from "@/server/db/client";
import { users } from "@/server/db/schema";
import { listMethodsForStatement, pickableMethods } from "@/server/payments/methods";
import { BillBuilder } from "../../new/bill-builder";
import { EditGate } from "./edit-gate";
import { PageTransition } from "@/components/page-transition";

export const metadata: Metadata = { title: "Edit ambag" };

/** People in the saved split who are not on the active list any more: they stay in, locked. */
function deactivatedInSplit(ids: string[], active: Participant[]): Participant[] {
  const known = new Set(active.map((p) => p.id));
  const missing = ids.filter((id) => !known.has(id));
  if (missing.length === 0) return [];
  return getDb()
    .select()
    .from(users)
    .where(inArray(users.id, missing))
    .all()
    .map((u) => ({ id: u.id, name: u.name?.trim() || u.email, email: null, isGuest: u.isGuest, isAdmin: u.role === "ADMIN", inactive: true }));
}

export default async function EditAmbagPage({ params }: PageProps<"/admin/ambag/[id]/edit">) {
  await requireAdmin();
  const { id } = await params;
  const db = getDb();
  const detail = getBillDetail(db, id);
  if (!detail) notFound();
  const { bill } = detail;
  // The detail page says why: someone reported a payment, or the ambag was cancelled.
  if (bill.cancelledAt || findEditBlocker(db, bill.id)) redirect(`/admin/ambag/${bill.id}`);

  const draft = draftFromSplitInput(bill.splitInput);
  const active = listParticipants(db);
  const people = [...active, ...deactivatedInSplit(Object.keys(draft.rows), active)];
  const methods = pickableMethods(db);
  // The saved list, or every active method when none was chosen; one that was switched off since drops out.
  const allowed = new Set(listMethodsForStatement(db, { billId: bill.id, subscriptionId: "" }).map((m) => m.id));

  return (
    <PageTransition>
      <div className="flex flex-col gap-6">
        <header>
          <Link href={`/admin/ambag/${bill.id}`} className="inline-flex min-h-11 items-center text-sm font-semibold text-muted-foreground underline underline-offset-4">
            Back to the ambag
          </Link>
          <h1 className="font-display text-display mt-2">Edit · {bill.title}</h1>
          <p className="mt-2 text-muted-foreground">Friends can&apos;t send a payment while this page is open. Nothing changes until you save.</p>
        </header>
        <EditGate billId={bill.id}>
          <BillBuilder
            currentUserId={bill.createdBy}
            billId={bill.id}
            defaultDueDate={manilaDateKey(bill.dueAt)}
            people={people}
            methods={methods}
            initial={{
              title: bill.title,
              note: bill.note ?? "",
              dueDate: manilaDateKey(bill.dueAt),
              methodIds: methods.filter((m) => allowed.has(m.id)).map((m) => m.id),
              draft,
              revision: bill.revision,
            }}
          />
        </EditGate>
      </div>
    </PageTransition>
  );
}
