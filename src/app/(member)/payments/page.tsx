import { ParamToast } from "@/components/param-toast";
import { History } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { EmptyState } from "@/components/empty-state";
import { PaymentPill } from "@/components/payment-pill";
import { formatDateTime, formatShortDate } from "@/lib/dates";
import { formatMinor } from "@/lib/money";
import { requireUser } from "@/server/auth/session";
import { statementTitle } from "@/lib/statement-view";
import { getDb } from "@/server/db/client";
import { listPaymentsForUser } from "@/server/payments/history";
import { PageTransition } from "@/components/page-transition";

export const metadata: Metadata = { title: "Payment history" };

export default async function PaymentsPage({ searchParams }: PageProps<"/payments">) {
  const user = await requireUser();
  const { sent } = await searchParams;
  const rows = listPaymentsForUser(getDb(), user.id); // newest first
  const latestPaymentFor = new Map<string, string>();
  for (const row of rows) if (!latestPaymentFor.has(row.statementId)) latestPaymentFor.set(row.statementId, row.id);

  return (
    <PageTransition>
      <div className="flex max-w-2xl flex-col gap-8">
        <header>
          <h1 className="font-display text-display">Payment history</h1>
          <p className="mt-3 text-muted-foreground">Every payment you reported or the admin recorded, and where each one stands.</p>
        </header>

        {sent === "1" ? <ParamToast param="sent" message="Payment sent" /> : null}

        {rows.length === 0 ? (
          <EmptyState
            icon={<History />}
            title="No payments yet"
            description="When you report a payment, or the admin records one, it shows up here with its status."
          />
        ) : (
          <ul className="flex flex-col gap-3">
            {rows.map((row) => (
              <li key={row.id} className="sheet flex flex-col gap-2 p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-display text-title">
                      {row.amountMinor === 0 ? `Waived ${formatMinor(row.waivedMinor, row.currency)}` : formatMinor(row.amountMinor, row.currency)}
                    </p>
                    <Link
                      href={`/statements/${row.statementId}`}
                      className="font-semibold underline underline-offset-4"
                    >
                      {statementTitle(row)}
                    </Link>
                  </div>
                  <PaymentPill status={row.status} />
                </div>
                {row.amountMinor === 0 ? null : (
                  <>
                    <p className="text-sm text-muted-foreground">
                      {row.destinationLabel ? `${row.sendingApp ?? "Paid"} to ${row.destinationLabel}` : (row.sendingApp ?? "Method not specified")} · {row.transactionRef ? <>reference <span className="font-mono">{row.transactionRef}</span></> : "reference not specified"}
                    </p>
                    {row.waivedMinor > 0 ? <p className="text-sm font-semibold">{formatMinor(row.waivedMinor, row.currency)} waived</p> : null}
                  </>
                )}
                <p className="text-sm text-muted-foreground">
                  {row.source === "ADMIN" ? "Recorded by the admin" : "Reported"} {formatDateTime(row.submittedAt)}
                  {row.source === "ADMIN" && row.transactionDate ? ` · Paid ${formatShortDate(row.transactionDate)}` : ""}
                </p>
                {row.status === "REVERSED" ? (
                  <p className="text-sm font-semibold break-words">
                    Reversed{row.reversedAt ? ` ${formatDateTime(row.reversedAt)}` : ""}: {row.reversalReason}
                  </p>
                ) : null}
                {row.status === "DECLINED" && row.declineReason ? (
                  <p className="text-sm font-semibold">
                    Reason: {row.declineReason.replace(/[.\s]+$/, "")}.
                    {/* Only the latest report for a statement can usefully be re-sent. */}
                    {latestPaymentFor.get(row.statementId) === row.id ? (
                      <>
                        {" "}
                        <Link href={`/pay/${row.statementId}`} className="underline underline-offset-4">
                          Resubmit payment
                        </Link>
                      </>
                    ) : null}
                  </p>
                ) : null}
                {row.status === "APPROVED" && row.amountMinor > 0 ? (
                  <Link href={`/payments/${row.id}`} prefetch={false} className="inline-flex min-h-11 items-center self-start text-sm font-semibold underline underline-offset-4">
                    Payment acknowledgment<span className="sr-only"> for {formatMinor(row.amountMinor, row.currency)}</span>
                  </Link>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </PageTransition>
  );
}
