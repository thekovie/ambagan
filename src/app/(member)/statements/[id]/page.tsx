import { TriangleAlert } from "lucide-react";
import { eq } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Wordmark } from "@/components/brand/wordmark";
import { PaymentMethodsList, methodCard } from "@/components/payment-methods-list";
import { ShareBreakdown } from "@/components/share-breakdown";
import { PrintButton } from "@/components/print-button";
import { Sticker } from "@/components/sticker";
import { StatementAction } from "@/components/statement-action";
import { formatLongDate } from "@/lib/dates";
import { formatMinor } from "@/lib/money";
import { reversedNotice } from "@/lib/payment-entry";
import { differenceNote, isPartlyPaid } from "@/lib/settlement";
import { STATUS_META } from "@/lib/status";
import { effectiveStatus, shownStatus, stickerProps } from "@/lib/statement-view";
import { cn } from "@/lib/utils";
import { requireUser } from "@/server/auth/session";
import { buildingPenaltyFor } from "@/server/billing/penalty";
import { periodLabel } from "@/server/billing/period";
import { getShareForStatement } from "@/server/bills";
import { getStatementForUser } from "@/server/billing/statements";
import { getDb } from "@/server/db/client";
import { subscriptions } from "@/server/db/schema";
import { listMethodsForStatement } from "@/server/payments/methods";
import { latestPaymentOf, settlementFor } from "@/server/payments/received";
import { PageTransition } from "@/components/page-transition";

export const metadata: Metadata = { title: "Statement" };

export default async function StatementPage({ params }: PageProps<"/statements/[id]">) {
  const user = await requireUser();
  const { id } = await params;
  const db = getDb();
  // Ownership is part of the query: someone else's statement is a 404, not a 403.
  const statement = getStatementForUser(db, user.id, id);
  if (!statement) notFound();

  const plan = db.select().from(subscriptions).where(eq(subscriptions.id, statement.subscriptionId)).get();
  // A share of an ambag bill: how it was split (only this person's own lines) and the bill's note stand in for a plan's instructions.
  const share = statement.billId ? getShareForStatement(db, user.id, statement.id) : null;
  const shown = effectiveStatus(statement);
  const payable = shown === "UNPAID" || shown === "OVERDUE";
  const methods = payable ? listMethodsForStatement(db, statement) : [];
  const settlement = settlementFor(db, statement);
  const difference = differenceNote(settlement, statement.currency);
  const reversed = payable ? reversedNotice(latestPaymentOf(db, statement.id)) : null;
  const building = buildingPenaltyFor(db, statement.id);

  const details: [string, string][] = [
    ["Reference", statement.reference],
    ...(share
      ? ([["Ambag", statement.subscriptionName]] as [string, string][])
      : ([["Subscription", statement.subscriptionName], ["Billing period", periodLabel(statement.period)]] as [string, string][])),
    ["Issued", formatLongDate(statement.issuedAt)],
    ["Due", formatLongDate(statement.dueAt)],
    // Late fees from earlier months are shown apart from the plan's fee, so the total is never a mystery.
    ...(statement.penaltyMinor > 0
      ? ([
          ["Plan fee", formatMinor(statement.amountMinor - statement.penaltyMinor, statement.currency)],
          ["Late fees from earlier months", formatMinor(statement.penaltyMinor, statement.currency)],
        ] as [string, string][])
      : []),
    ["Amount", formatMinor(statement.amountMinor, statement.currency)],
    ...(difference || isPartlyPaid(statement)
      ? ([["Received", formatMinor(settlement.receivedMinor, statement.currency)]] as [string, string][])
      : []),
    ...(difference ? ([["Difference", difference]] as [string, string][]) : []),
    ["Outstanding balance", formatMinor(statement.outstandingMinor, statement.currency)],
    ["Status", STATUS_META[shownStatus(statement)].label],
  ];
  // The admin's internal reason stays admin-only (it can mention other people); members just see who cancelled.
  if (statement.status === "CANCELLED") details.push(["Note", "Cancelled by admin. Nothing is owed on this statement."]);

  return (
    <PageTransition>
      <div className="flex flex-col gap-6">
        {/* Print-only letterhead; the on-screen strip below is hidden when printing. */}
        <div className="hidden items-center justify-between border-b border-border pb-4 print:flex">
          <Wordmark />
          <p className="font-display text-title">Statement of Account</p>
        </div>

        <header className="print:hidden">
          <Link href="/statements" className="text-sm font-semibold text-muted-foreground underline underline-offset-4">
            All statements
          </Link>
          <h1 className="font-display mt-2 text-display">{share ? statement.subscriptionName : periodLabel(statement.period)}</h1>
        </header>

        <Sticker className="max-w-2xl print:hidden" {...stickerProps(statement)}>
          <StatementAction statement={statement} omitView />
        </Sticker>

        {reversed ? (
          <p role="note" className="flex max-w-2xl items-start gap-3 rounded-2xl bg-st-butter p-4 font-semibold text-st-ink print:hidden">
            <TriangleAlert className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
            <span className="min-w-0 break-words">{reversed}</span>
          </p>
        ) : null}

        {building && payable ? (
          <p role="note" className="max-w-2xl rounded-2xl border border-border bg-st-butter p-4 font-semibold text-st-ink print:hidden">
            Late fees are building up: {formatMinor(building, statement.currency)} so far. Pay or report your payment to stop the clock;
            whatever has built up is added to your next monthly statement.
          </p>
        ) : null}

        {share ? (
          <div className="max-w-2xl print:hidden">
            <ShareBreakdown share={share} currency={statement.currency} />
          </div>
        ) : null}

        <section aria-labelledby="details" className="sheet flex max-w-2xl flex-col gap-2 p-5 sm:p-6">
          <h2 id="details" className="font-display text-title">
            Statement details
          </h2>
          <dl className="divide-y divide-border">
            {details.map(([label, value]) => (
              <div key={label} className="flex flex-col gap-1 py-3 sm:flex-row sm:justify-between sm:gap-6">
                <dt className="text-sm font-semibold text-muted-foreground">{label}</dt>
                <dd className={cn("font-bold sm:text-right", label === "Reference" && "font-mono text-sm")}>{value}</dd>
              </div>
            ))}
          </dl>
        </section>

        {payable && (plan?.paymentInstructions || methods.length > 0) ? (
          <section aria-labelledby="how-to-pay" className="sheet flex max-w-2xl flex-col gap-5 p-5 sm:p-6 print:hidden">
            <h2 id="how-to-pay" className="font-display text-title">
              How to pay
            </h2>
            {plan?.paymentInstructions ? <p className="whitespace-pre-line">{plan.paymentInstructions}</p> : null}
            <PaymentMethodsList methods={methods.map(methodCard)} />
          </section>
        ) : null}

        <div>
          <PrintButton />
        </div>
      </div>
    </PageTransition>
  );
}
