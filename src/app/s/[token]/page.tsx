import { ParamToast } from "@/components/param-toast";
import { notFound } from "next/navigation";
import { EditLockBanner } from "@/app/(member)/pay/[statementId]/edit-lock-banner";
import { ApprovedPayments } from "@/components/approved-payments";
import { PayFlow } from "@/components/pay-flow";
import { PaymentNotice } from "@/components/payment-notice";
import { TooManyTries } from "@/components/too-many-tries";
import { ShareBreakdown } from "@/components/share-breakdown";
import { Sticker } from "@/components/sticker";
import { toLocalInputValue } from "@/lib/dates";
import { paymentNotice, type PaymentNotice as Notice } from "@/lib/payment-entry";
import { settlementNote } from "@/lib/settlement";
import { stickerProps } from "@/lib/statement-view";
import { editStatusFor } from "@/server/bills";
import { getDb } from "@/server/db/client";
import { approvedPayments } from "@/server/payments/received";
import { requireShareAccess } from "@/server/share/access";
import { getShareLinkView } from "@/server/share/view";
import { submitSharedPaymentAction } from "./actions";
import { PageTransition } from "@/components/page-transition";

const CANCELLED: Notice = { tone: "done", text: "This ambag was cancelled. Nothing is owed." };

/** One person's private page for their share of an ambag: what they owe and why, how to pay, and reporting it. */
export default async function SharePage({ params, searchParams }: PageProps<"/s/[token]">) {
  const { token } = await params;
  const access = await requireShareAccess(token);
  if (!access.ok) {
    if (access.limited) return <TooManyTries />;
    notFound(); // the same answer for a wrong, replaced or expired link
  }

  const now = new Date();
  const view = getShareLinkView(getDb(), access, now);
  const { sent } = await searchParams;
  const firstName = access.user.name?.trim().split(/\s+/)[0];
  const { share, status, latestPayment } = view;
  const received = settlementNote(view.settlement, view.statement.currency);
  const edit = editStatusFor(getDb(), view.statement, now);
  const notice =
    status === "CANCELLED"
      ? CANCELLED
      : paymentNotice({
          status,
          latest: latestPayment,
          receivedMinor: view.settlement.receivedMinor,
          outstandingMinor: view.statement.outstandingMinor,
          currency: view.statement.currency,
        });
  const payments = approvedPayments(getDb(), view.statement.id);
  const newest = payments.at(-1);

  return (
    <PageTransition>
      <div className="flex flex-col gap-6">
        <header>
          <p className="text-muted-foreground">{firstName ? `Hi ${firstName}, here's your ambag` : "Your ambag"}</p>
          <h1 className="font-display text-display mt-1">{share.title}</h1>
        </header>

        {view.payable && view.methods.length > 0 ? <EditLockBanner edit={edit} /> : null}

        {sent === "1" ? <ParamToast param="sent" message="Payment sent" /> : null}

        <Sticker {...stickerProps(view.statement, now)} />
        {received ? <p className="font-semibold tabular-nums">{received}</p> : null}

        <PaymentNotice notice={notice} resubmitHref="#report" acknowledgmentHref={newest ? `/s/${token}/payments/${newest.id}` : undefined} />

        <ShareBreakdown share={share} currency={view.statement.currency} collapsed />

        {view.payable ? (
          view.methods.length === 0 ? (
            <p className="text-muted-foreground">The admin hasn&apos;t set up a payment method yet, so there&apos;s nowhere to send this. Please ask them to add one.</p>
          ) : (
            <PayFlow
              methods={view.methods}
              reference={view.statement.reference}
              shareToken={token}
              latestPaymentId={latestPayment?.id}
              action={submitSharedPaymentAction.bind(null, token)}
              uncertain="reload"
              edit={edit}
              statusUrl={`/api/s/${token}/edit-status`}
              statementId={view.statement.id}
              submissionId={crypto.randomUUID()}
              currency={view.statement.currency}
              outstandingMinor={view.statement.outstandingMinor}
              defaultDate={toLocalInputValue(now)}
            />
          )
        ) : null}

        <ApprovedPayments payments={payments} currency={view.statement.currency} base={`/s/${token}/payments`} />
      </div>
    </PageTransition>
  );
}
