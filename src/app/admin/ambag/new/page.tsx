import type { Metadata } from "next";
import Link from "next/link";
import { requireAdmin } from "@/server/auth/session";
import { listBills, listParticipants } from "@/server/bills";
import { pickableMethods } from "@/server/payments/methods";
import { manilaDateKey } from "@/server/billing/period";
import { getDb } from "@/server/db/client";
import { BillBuilder } from "./bill-builder";
import { PageTransition } from "@/components/page-transition";

export const metadata: Metadata = { title: "New ambag" };

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** A week from today, as a Manila calendar date ("YYYY-MM-DD"). */
const inAWeek = () => manilaDateKey(new Date(Date.now() + WEEK_MS));

export default async function NewAmbagPage() {
  const admin = await requireAdmin();
  const people = listParticipants(getDb());
  // Made here, not in the browser, so the form is stable for this page load and a double submit is the same bill.
  const billId = crypto.randomUUID();
  const defaultDueDate = inAWeek();
  // For the paste panel's "You may already have this one".
  const existing = listBills(getDb()).flatMap(({ bill }) =>
    bill.cancelledAt ? [] : [{ id: bill.id, title: bill.title, totalMinor: bill.totalMinor, createdAt: bill.createdAt, amounts: bill.splitResult.shares.map((s) => s.amountMinor) }],
  );

  return (
    <PageTransition>
      <div className="flex flex-col gap-6">
        <header>
          <Link href="/admin/ambag" className="inline-flex min-h-11 items-center text-sm font-semibold text-muted-foreground underline underline-offset-4">
            All ambag
          </Link>
          <h1 className="font-display text-display mt-2">New ambag</h1>
          <p className="mt-2 text-muted-foreground">You paid, the group chips in. Three quick steps.</p>
        </header>
        <BillBuilder currentUserId={admin.id} billId={billId} defaultDueDate={defaultDueDate} people={people} methods={pickableMethods(getDb())} existing={existing} />
      </div>
    </PageTransition>
  );
}
