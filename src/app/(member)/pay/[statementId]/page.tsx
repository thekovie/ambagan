import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PayFlow } from "@/components/pay-flow";
import { PaymentNotice } from "@/components/payment-notice";
import { Sticker } from "@/components/sticker";
import { toLocalInputValue } from "@/lib/dates";
import { methodCard } from "@/lib/method-card";
import { paymentNotice } from "@/lib/payment-entry";
import { effectiveStatus, stickerProps } from "@/lib/statement-view";
import { requireUser } from "@/server/auth/session";
import { getStatementForUser } from "@/server/billing/statements";
import { getDb } from "@/server/db/client";
import { listMethodsForStatement } from "@/server/payments/methods";
import { approvedPayments, latestPaymentOf, settlementFor } from "@/server/payments/received";
import { submitPaymentAction } from "./actions";
import { editStatusFor } from "@/server/bills";
import { EditLockBanner } from "./edit-lock-banner";
import { PageTransition } from "@/components/page-transition";

export const metadata: Metadata = { title: "Report a payment" };

export default async function PayPage({ params }: PageProps<"/pay/[statementId]">) {
  const user = await requireUser();
  const { statementId } = await params;
  const db = getDb();
  const statement = getStatementForUser(db, user.id, statementId);
  if (!statement) notFound();

  const shown = effectiveStatus(statement);
  const payable = shown === "UNPAID" || shown === "OVERDUE";
  const methods = listMethodsForStatement(db, statement);
  const edit = editStatusFor(db, statement);
  const latest = latestPaymentOf(db, statement.id);
  const notice = paymentNotice({
    status: shown,
    latest,
    receivedMinor: settlementFor(db, statement).receivedMinor,
    outstandingMinor: statement.outstandingMinor,
    currency: statement.currency,
  });
  const newest = approvedPayments(db, statement.id).at(-1);

  return (
    <PageTransition>
      <div className="flex max-w-2xl flex-col gap-6">
        <header>
          <Link href={`/statements/${statement.id}`} className="inline-flex min-h-11 items-center text-sm font-semibold text-muted-foreground underline underline-offset-4">
            Back to the statement
          </Link>
          <h1 className="font-display mt-2 text-display">Report your payment</h1>
        </header>

        {payable && methods.length > 0 ? <EditLockBanner edit={edit} /> : null}

        <Sticker compact {...stickerProps(statement)} />

        <PaymentNotice notice={notice} resubmitHref="#report" acknowledgmentHref={newest ? `/payments/${newest.id}` : undefined} />

        {!payable ? (
          <p className="text-muted-foreground">
            This statement isn&apos;t waiting for a payment right now.{" "}
            <Link href={`/statements/${statement.id}`} className="font-semibold text-foreground underline underline-offset-4">
              See where it stands
            </Link>
            .
          </p>
        ) : methods.length === 0 ? (
          <p className="text-muted-foreground">
            The admin hasn&apos;t set up a payment method yet, so there&apos;s nowhere to report a payment to. Please ask them to add one.
          </p>
        ) : (
          <PayFlow
            methods={methods.map(methodCard)}
            reference={statement.reference}
            latestPaymentId={latest?.id}
            statementId={statement.id}
            submissionId={crypto.randomUUID()}
            currency={statement.currency}
            outstandingMinor={statement.outstandingMinor}
            action={submitPaymentAction}
            uncertain="history"
            edit={edit}
            statusUrl={statement.billId ? `/api/statements/${statement.id}/edit-status` : undefined}
            defaultDate={toLocalInputValue(new Date())}
          />
        )}
      </div>
    </PageTransition>
  );
}
