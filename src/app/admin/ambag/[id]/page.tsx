import { ParamToast } from "@/components/param-toast";
import { CircleCheck, Info, Pencil } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PaymentControls } from "@/components/payment-entries";
import { RemindForm } from "@/components/remind-form";
import { StatusPill } from "@/components/status-pill";
import { buttonVariants } from "@/components/ui/button";
import { getEnv } from "@/env";
import { formatDate } from "@/lib/dates";
import { formatMinor } from "@/lib/money";
import { remindedLine, shareMessage } from "@/lib/share-message";
import { differenceNote, isPartlyPaid, receivedLine, settlementNote, settlementOf, settlementTotals } from "@/lib/settlement";
import { shownStatus } from "@/lib/statement-view";
import { cn } from "@/lib/utils";
import { requireAdmin } from "@/server/auth/session";
import { isPlaceholderEmail } from "@/lib/guest";
import { findEditBlocker, getBillDetail } from "@/server/bills";
import { getDb } from "@/server/db/client";
import { pickableMethods } from "@/server/payments/methods";
import { remindBillAction } from "@/app/admin/statements/actions";
import { shareLinkPath } from "@/server/share/token";
import { CancelBillForm, ShareActions } from "./bill-actions";
import { PageTransition } from "@/components/page-transition";

export const metadata: Metadata = { title: "Ambag" };

const HOW: Record<string, string> = {
  EQUAL: "Split equally",
  SHARES: "Split by shares",
  PERCENT: "Split by percentage",
  EXACT: "Set amounts",
  ITEMS: "Split by what each person had",
};

export default async function AmbagDetailPage({ params, searchParams }: PageProps<"/admin/ambag/[id]">) {
  await requireAdmin();
  const { id } = await params;
  const { created, updated } = await searchParams;
  const detail = getBillDetail(getDb(), id);
  if (!detail) notFound();

  const { bill, rows, adminShareMinor } = detail;
  const appUrl = getEnv().APP_URL;
  const money = (minor: number) => formatMinor(minor, bill.currency);
  const totals = settlementTotals(rows);
  const difference = differenceNote(totals, bill.currency);
  const methods = pickableMethods(getDb());
  const blocker = bill.cancelledAt ? null : findEditBlocker(getDb(), bill.id);
  // People taken out in an edit sort last; in a cancelled ambag every row is cancelled, so none count as removed.
  const isRemoved = (status: string) => !bill.cancelledAt && status === "CANCELLED";
  const shown = [...rows].sort((a, b) => Number(isRemoved(a.status)) - Number(isRemoved(b.status)));
  const owing = rows.filter((r) => r.status === "UNPAID" || r.status === "OVERDUE").length;

  return (
    <PageTransition>
      <div className="flex flex-col gap-6">
        <header>
          <Link href="/admin/ambag" className="inline-flex min-h-11 items-center text-sm font-semibold text-muted-foreground underline underline-offset-4">
            All ambag
          </Link>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
            <h1 className="font-display text-display">{bill.title}</h1>
            {bill.cancelledAt || blocker ? null : (
              <Link href={`/admin/ambag/${bill.id}/edit`} className={cn(buttonVariants({ variant: "secondary" }))}>
                <Pencil data-icon="inline-start" /> Edit
              </Link>
            )}
          </div>
          <p className="mt-2 text-muted-foreground">
            {money(bill.totalMinor)} · {HOW[bill.splitMethod]} · due {formatDate(bill.dueAt)}
            {bill.cancelledAt ? " · Cancelled" : ""}
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            You paid {money(bill.totalMinor)}; your own share is {money(adminShareMinor)}.
          </p>
          {bill.note ? <p className="mt-2 whitespace-pre-line">{bill.note}</p> : null}
        </header>

        {created === "1" ? (
          <p role="status" className="flex items-start gap-3 rounded-2xl bg-st-mint p-4 font-semibold text-st-ink">
            <CircleCheck className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
            Created. Friends with an email are being emailed. For everyone else, copy their link or message below and send it however you like.
          </p>
        ) : null}

        {updated === "1" ? (
          <p role="status" className="flex items-start gap-3 rounded-2xl bg-st-mint p-4 font-semibold text-st-ink">
            <CircleCheck className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
            Friends whose amount or due date changed are being emailed. Their links stay the same.
          </p>
        ) : null}

        {created === "1" ? <ParamToast param="created" message="Ambag created" /> : null}
        {updated === "1" ? <ParamToast param="updated" message="Ambag updated" /> : null}

        {blocker ? (
          <p role="note" className="flex items-start gap-3 rounded-2xl bg-secondary p-4 font-semibold">
            <Info className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
            {blocker.paid ? "Someone has already paid into this. Undo their payment first." : `${blocker.name} reported a payment, so this can't be edited.`}
          </p>
        ) : null}

        <section aria-label="Where it stands" className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-3">
            {[
              ["Collected", money(totals.receivedMinor), "bg-st-mint"],
              ["Still to collect", money(totals.outstandingMinor), "bg-st-butter"],
            ].map(([label, value, tone]) => (
              <div key={label} className={`rounded-2xl p-4 text-st-ink ${tone}`}>
                <p className="text-sm font-semibold">{label}</p>
                <p className="font-display text-2xl tabular-nums">{value}</p>
              </div>
            ))}
          </div>
          {totals.awaitingMinor > 0 || difference ? (
            <div className="text-sm text-muted-foreground tabular-nums">
              {totals.awaitingMinor > 0 ? <p>{money(totals.awaitingMinor)} of this is waiting for your check.</p> : null}
              {difference ? <p>{difference}</p> : null}
            </div>
          ) : null}
        </section>

        <section aria-labelledby="people" className="flex flex-col gap-3">
          <h2 id="people" className="font-display text-title">
            Everyone&apos;s share
          </h2>
          {owing >= 2 ? (
            <div className="flex flex-wrap items-center gap-2">
              <RemindForm action={remindBillAction} field={{ name: "billId", value: bill.id }} confirmLabel={`Sure? Email ${owing} people`}>
                Email everyone who still owes ({owing})
              </RemindForm>
            </div>
          ) : null}
          {rows.length === 0 ? <p className="text-muted-foreground">Nobody to collect from: only your own share is in this one.</p> : null}
          <ul className="flex flex-col gap-3">
            {shown.map((row) => {
              const url = `${appUrl}${shareLinkPath(row)}`;
              const partly = isPartlyPaid(row);
              const received = partly ? receivedLine(row, bill.currency) : settlementNote(settlementOf(row), bill.currency);
              const first = row.memberName.split(/\s+/)[0];
              const open = row.status === "UNPAID" || row.status === "OVERDUE";
              const reminded = open ? remindedLine(row) : "";
              const message = shareMessage({ name: row.memberName, isGuest: row.isGuest, dashboardLink: `${appUrl}/dashboard` }, [
                {
                  ...row,
                  isBill: true,
                  subscriptionName: bill.title,
                  periodLabel: "",
                  currency: bill.currency,
                  dueAt: bill.dueAt,
                  edited: bill.revision > 0,
                  link: url,
                },
              ]);
              if (isRemoved(row.status)) {
                return (
                  <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-dashed border-input p-4 text-muted-foreground sm:p-5">
                    <div className="flex flex-col">
                      <span className="font-display text-xl">{row.memberName}</span>
                      <span className="text-sm">Removed from this ambag</span>
                    </div>
                    <span className="font-bold tabular-nums line-through">
                      <span className="sr-only">Was </span>
                      {money(row.amountMinor)}
                    </span>
                  </li>
                );
              }
              return (
                <li key={row.id} className="sheet flex flex-col gap-3 p-4 sm:p-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <span className="font-display min-w-0 text-xl break-words">{row.memberName}</span>
                      {row.isGuest ? <span className="rounded-full bg-st-butter px-2.5 py-0.5 text-xs font-bold text-st-ink">Guest</span> : null}
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-bold tabular-nums">{money(row.amountMinor)}</span>
                      <StatusPill status={shownStatus(row)} />
                    </div>
                  </div>
                  {received ? <p className="text-sm text-muted-foreground tabular-nums">{received}</p> : null}
                  {reminded ? <p className="text-sm text-muted-foreground">{reminded}</p> : null}
                  {row.status === "UNDER_VERIFICATION" ? (
                    <div className="flex flex-wrap items-center gap-3">
                      <p className="text-sm text-muted-foreground">{first} says they paid. Check your account, then approve it.</p>
                      {/* A plain link: a Next <Link> doesn't update :target on the Verify page. */}
                      <a href={`/admin/payments#${row.pendingPaymentId}`} className={cn(buttonVariants({ variant: "candy" }))}>
                        Review payment<span className="sr-only"> from {row.memberName}</span>
                      </a>
                    </div>
                  ) : null}
                  <ShareActions
                    billId={bill.id}
                    statementId={row.id}
                    name={row.memberName}
                    url={url}
                    message={message}
                    open={open}
                    userId={row.userId}
                    email={isPlaceholderEmail(row.memberEmail) ? null : row.memberEmail}
                    isGuest={row.isGuest}
                  />
                  <PaymentControls
                    statementId={row.id}
                    name={first}
                    status={row.status}
                    amountMinor={row.amountMinor}
                    outstandingMinor={row.outstandingMinor}
                    receivedMinor={row.receivedMinor}
                    currency={bill.currency}
                    payments={row.payments}
                    methods={methods}
                    recordId={crypto.randomUUID()}
                    waiveId={crypto.randomUUID()}
                  />
                </li>
              );
            })}
          </ul>
        </section>

        {bill.cancelledAt || blocker ? null : (
          <section aria-labelledby="cancel" className="sheet flex flex-col gap-3 p-5 sm:p-6">
            <h2 id="cancel" className="font-display text-title">
              Made a mistake?
            </h2>
            <p className="text-sm text-muted-foreground">
              Cancelling only works while nobody has paid or reported paying.
            </p>
            <CancelBillForm billId={bill.id} />
          </section>
        )}
      </div>
    </PageTransition>
  );
}
