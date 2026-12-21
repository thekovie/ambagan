import { BadgeCheck, CircleCheck, TriangleAlert } from "lucide-react";
import type { Metadata } from "next";
import { CopyField } from "@/components/copy-field";
import { EmptyState } from "@/components/empty-state";
import { PaymentPill } from "@/components/payment-pill";
import { formatDateTime } from "@/lib/dates";
import { formatMinor } from "@/lib/money";
import { describeMismatch } from "@/lib/payment-mismatch";
import { requireAdmin } from "@/server/auth/session";
import { statementTitle } from "@/lib/statement-view";
import { getDb } from "@/server/db/client";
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

  return (
    <PageTransition>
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
                  <li key={p.id} className="sheet overflow-hidden">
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
                          <dd className="font-bold">{p.destinationLabel}</dd>
                        </div>
                        <div>
                          <dt className="font-semibold text-muted-foreground">Paid from</dt>
                          <dd className="font-bold">{p.sendingApp}</dd>
                        </div>
                        <div className="col-span-2">
                          <dt className="font-semibold text-muted-foreground">Time they gave</dt>
                          <dd className="font-bold">
                            {formatDateTime(p.transactionDate)} <span className="font-normal text-muted-foreground">· reported {formatDateTime(p.submittedAt)}</span>
                          </dd>
                        </div>
                        <div className="col-span-2">
                          <dt className="mb-1 font-semibold text-muted-foreground">Reference number</dt>
                          <dd>
                            <CopyField value={p.transactionRef} label={`Reference number from ${name}`} />
                          </dd>
                        </div>
                        {p.notes ? (
                          <div className="col-span-2">
                            <dt className="font-semibold text-muted-foreground">Their note</dt>
                            <dd className="whitespace-pre-line font-bold">{p.notes}</dd>
                          </div>
                        ) : null}
                      </dl>

                      {p.referenceSeenDeclined || p.previousAttempts.length > 0 ? (
                        <div className="flex max-w-2xl flex-col gap-2 rounded-xl border-2 border-dashed border-input p-4 text-sm">
                          <p className="font-bold">Worth a closer look</p>
                          {p.referenceSeenDeclined ? (
                            <p>This reference number was declined on an earlier report.</p>
                          ) : null}
                          {p.previousAttempts.map((attempt) => (
                            <p key={attempt.id}>
                              Earlier report ({formatMinor(attempt.amountMinor, p.currency)}, ref{" "}
                              <span className="font-mono">{attempt.transactionRef}</span>) was declined
                              {attempt.declineReason ? `: ${attempt.declineReason}` : "."}
                            </p>
                          ))}
                        </div>
                      ) : null}

                      <ReviewActions
                        paymentId={p.id}
                        memberName={name}
                        consequence={mismatch?.consequence}
                        confirmLabel={mismatch?.confirmLabel}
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
              {reviewed.map((r) => (
                <li key={r.id} className="sheet flex flex-col gap-1 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="font-bold">
                      {r.memberName || r.memberEmail} · {formatMinor(r.amountMinor, r.currency)} · {statementTitle(r)}
                    </p>
                    <PaymentPill status={r.status} />
                  </div>
                  <p className="text-sm text-muted-foreground">
                    {r.reviewedAt ? formatDateTime(r.reviewedAt) : ""}
                    {r.reviewerName ? ` · by ${r.reviewerName}` : ""} · ref <span className="font-mono">{r.transactionRef}</span>
                  </p>
                  {r.declineReason ? <p className="text-sm">Reason: {r.declineReason}</p> : null}
                  {r.adjustmentNote ? <p className="text-sm">Accepted with a different amount: {r.adjustmentNote}</p> : null}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </PageTransition>
  );
}
