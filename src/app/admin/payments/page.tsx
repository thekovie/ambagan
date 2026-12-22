import { BadgeCheck, CircleCheck, TriangleAlert } from "lucide-react";
import type { Metadata } from "next";
import { CopyField } from "@/components/copy-field";
import { EmptyState } from "@/components/empty-state";
import { FocusHashTarget } from "@/components/focus-hash-target";
import { PaymentPill } from "@/components/payment-pill";
import { UndoPayment } from "@/components/undo-payment";
import { formatDateTime, formatShortDate } from "@/lib/dates";
import { formatMinor } from "@/lib/money";
import { describeMismatch } from "@/lib/payment-mismatch";
import { owedWithout } from "@/lib/settlement";
import { requireAdmin } from "@/server/auth/session";
import { statementTitle } from "@/lib/statement-view";
import { getDb } from "@/server/db/client";
import { paymentSummaries } from "@/server/payments/received";
import { listPendingPayments, listReviewedPayments } from "@/server/payments/verify";
import { ReviewActions } from "./review-actions";
import { PageTransition } from "@/components/page-transition";

export const metadata: Metadata = { title: "Verify payments" };

const REVIEWED_LIMIT = 20;

export default async function AdminPaymentsPage() {
  await requireAdmin();
  const db = getDb();
  const pending = listPendingPayments(db);
  const reviewed = listReviewedPayments(db, REVIEWED_LIMIT);
  const summaries = paymentSummaries(db, reviewed.map((r) => r.statementId));

  return (
    <PageTransition>
      <FocusHashTarget />
      <div className="flex flex-col gap-8">
        <header className="max-w-2xl">
          <h1 className="font-display text-display">Verify payments</h1>
          <p className="mt-2 text-muted-foreground">
            Check each one in the account that received it, then approve or decline. We keep no receipt screenshots: your own
            account is the evidence.
          </p>
        </header>

        <section aria-labelledby="waiting" className="flex flex-col gap-4">
          <h2 id="waiting" aria-live="polite" className="font-display text-title">
            Waiting for you ({pending.length})
          </h2>
          {pending.length === 0 ? (
            <EmptyState
              icon={<BadgeCheck />}
              title="All caught up"
              description="When a member reports a payment it appears here for you to check."
            />
          ) : (
            <ul className="flex flex-col gap-4">
              {pending.map((p) => {
                const name = p.memberName || p.memberEmail;
                const mismatch = p.amountMatches ? null : describeMismatch(p.expectedMinor, p.submittedMinor, p.currency);
                return (
                  <li
                    key={p.id}
                    id={p.id}
                    tabIndex={-1}
                    className="sheet scroll-mt-4 overflow-hidden target:outline-3 target:outline-offset-4 target:outline-ring"
                  >
                    <div className="bg-st-butter px-5 py-4 text-st-ink sm:px-6">
                      <p className="font-display text-title">{name}</p>
                      <p className="text-sm">
                        {statementTitle(p)} ·{" "}
                        <span className="font-mono">{p.statementReference}</span>
                      </p>
                    </div>

                    <div className="flex flex-col gap-5 p-5 sm:p-6">
                      {p.amountMatches ? (
                        // The usual case: one number and a tick, not the same amount twice.
                        <div className="flex flex-wrap items-center gap-3">
                          <p className="font-display text-4xl">{formatMinor(p.submittedMinor, p.currency)}</p>
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-st-mint px-3 py-1 text-sm font-bold text-st-ink">
                            <CircleCheck className="size-4" aria-hidden="true" /> Matches what they owe
                          </span>
                        </div>
                      ) : (
                        <dl className="grid max-w-2xl grid-cols-[auto_1fr] items-baseline gap-x-6 gap-y-1">
                          <dt className="text-sm font-semibold text-muted-foreground">Expected</dt>
                          <dd className="font-display text-title">{formatMinor(p.expectedMinor, p.currency)}</dd>
                          <dt className="text-sm font-semibold text-muted-foreground">Reported</dt>
                          <dd className="font-display text-title">{formatMinor(p.submittedMinor, p.currency)}</dd>
                          <dt className="text-sm font-semibold text-muted-foreground">Difference</dt>
                          <dd className="font-display text-title">
                            <TriangleAlert className="mr-2 inline size-5 align-[-0.1em]" aria-hidden="true" />
                            {mismatch?.differenceLabel}
                          </dd>
                        </dl>
                      )}

                      <dl className="grid max-w-2xl grid-cols-2 gap-x-6 gap-y-3 text-sm">
                        <div>
                          <dt className="font-semibold text-muted-foreground">Look in your</dt>
                          <dd className="font-bold">{p.destinationLabel ?? "Not specified"}</dd>
                        </div>
                        <div>
                          <dt className="font-semibold text-muted-foreground">Paid from</dt>
                          <dd className="font-bold">{p.sendingApp ?? "Not specified"}</dd>
                        </div>
                        <div className="col-span-2">
                          <dt className="font-semibold text-muted-foreground">Time they gave</dt>
                          <dd className="font-bold">
                            {p.transactionDate ? formatDateTime(p.transactionDate) : "Not specified"} <span className="font-normal text-muted-foreground">· reported {formatDateTime(p.submittedAt)}</span>
                          </dd>
                        </div>
                        <div className="col-span-2">
                          <dt className="mb-1 font-semibold text-muted-foreground">Reference number</dt>
                          <dd>
                            <CopyField value={p.transactionRef ?? "Not specified"} label={`Reference number from ${name}`} />
                          </dd>
                        </div>
                        {p.notes ? (
                          <div className="col-span-2">
                            <dt className="font-semibold text-muted-foreground">Their note</dt>
                            <dd className="whitespace-pre-line font-bold">{p.notes}</dd>
                          </div>
                        ) : null}
                      </dl>

                      {p.referenceSeenDeclined || p.referenceSeenReversed || p.previousAttempts.length > 0 ? (
                        <div className="flex max-w-2xl flex-col gap-2 rounded-xl border-2 border-dashed border-input p-4 text-sm">
                          <p className="font-bold">Worth a closer look</p>
                          {p.referenceSeenDeclined ? (
                            <p>This reference number was declined on an earlier report.</p>
                          ) : null}
                          {p.referenceSeenReversed ? (
                            <p>This reference number was on a payment that was undone.</p>
                          ) : null}
                          {p.previousAttempts.map((attempt) => (
                            <p key={attempt.id}>
                              Earlier report ({formatMinor(attempt.amountMinor, p.currency)}, {attempt.transactionRef ? <>ref <span className="font-mono">{attempt.transactionRef}</span></> : "reference not specified"}) was declined
                              {attempt.declineReason ? `: ${attempt.declineReason}` : "."}
                            </p>
                          ))}
                        </div>
                      ) : null}

                      <ReviewActions
                        paymentId={p.id}
                        memberName={name}
                        owedMinor={p.expectedMinor}
                        reportedMinor={p.submittedMinor}
                        currency={p.currency}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section aria-labelledby="history" className="flex flex-col gap-4">
          <h2 id="history" className="font-display text-title">
            Recently decided
          </h2>
          {reviewed.length === 0 ? (
            <p className="text-muted-foreground">Nothing decided yet.</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {reviewed.map((r) => {
                const name = r.memberName || r.memberEmail;
                const money = (minor: number) => formatMinor(minor, r.currency);
                const waiver = r.amountMinor === 0;
                const what = waiver ? `Waived ${money(r.waivedMinor)}` : money(r.amountMinor);
                const method = r.destinationLabel ?? (r.sendingApp === "Cash" ? "Cash" : "Not specified");
                return (
                  <li key={r.id} className="sheet flex flex-col gap-1 p-4 break-words">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <p className="min-w-0 font-bold">
                        {name} · {what} · {statementTitle(r)}
                      </p>
                      <PaymentPill status={r.status} />
                    </div>
                    <p className="text-sm text-muted-foreground">
                      {r.reviewedAt ? formatDateTime(r.reviewedAt) : ""}
                      {r.reviewerName ? ` · ${r.source === "ADMIN" ? "Recorded by" : "by"} ${r.reviewerName}` : ""}
                      {r.source === "ADMIN" && r.transactionDate ? ` · Paid ${formatShortDate(r.transactionDate)}` : ""}
                      {waiver ? null : (
                        <>
                          {" "}
                          · {method} · {r.transactionRef ? <>ref <span className="font-mono">{r.transactionRef}</span></> : "reference not specified"}
                        </>
                      )}
                    </p>
                    {r.reportedMinor !== null ? (
                      <p className="text-sm">
                        Reported {money(r.reportedMinor)}, corrected to {money(r.amountMinor)}
                      </p>
                    ) : null}
                    {r.declineReason ? <p className="text-sm">Reason: {r.declineReason}</p> : null}
                    {r.waivedMinor > 0 ? (
                      <p className="text-sm">
                        {waiver ? "Why" : `Waived ${money(r.waivedMinor)}`}: {r.adjustmentNote}
                      </p>
                    ) : r.adjustmentNote ? (
                      <p className="text-sm">Accepted with a different amount: {r.adjustmentNote}</p>
                    ) : null}
                    {r.status === "REVERSED" ? (
                      <p className="text-sm">
                        Reversed{r.reversedAt ? ` ${formatDateTime(r.reversedAt)}` : ""}: {r.reversalReason}
                      </p>
                    ) : null}
                    {r.status === "APPROVED" ? (
                      <div className="flex">
                        <UndoPayment
                          paymentId={r.id}
                          waiver={waiver}
                          name={name.split(/\s+/)[0]}
                          owedAfterMinor={owedWithout(r.statementAmountMinor, summaries.get(r.statementId)?.payments ?? [], r.id)}
                          currency={r.currency}
                          which={`${name}, ${what}`}
                        />
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </PageTransition>
  );
}
