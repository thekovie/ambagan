import { DetailsList, Letterhead } from "@/components/letterhead";
import { PaymentPill } from "@/components/payment-pill";
import { PrintButton } from "@/components/print-button";
import { ShareText } from "@/components/share-text";
import { formatMediumDate } from "@/lib/dates";
import { formatMinor } from "@/lib/money";
import type { Acknowledgment } from "@/server/payments/acknowledgment";

const NOT_A_RECEIPT = "This is an Ambagan payment acknowledgment, not an official bank receipt or tax document.";

/** One approved (or since reversed) payment, to show on screen, print or share. */
export function PaymentAcknowledgment({ acknowledgment: a, now, privateLink = false }: { acknowledgment: Acknowledgment; now: Date; privateLink?: boolean }) {
  const money = (minor: number) => formatMinor(minor, a.currency);
  const approved = a.status === "APPROVED";
  const status = approved ? "Confirmed" : "Reversed";
  const rows: [string, string][] = [
    ["Name", a.memberName],
    ["For", a.title],
    ["Statement", a.reference],
    ["Paid on", a.paidOn ? formatMediumDate(a.paidOn) : "Not specified"],
    ["Method", a.method ?? "Not specified"],
    ...(a.transactionRef ? ([["Reference", a.transactionRef]] as [string, string][]) : []),
    ["Status", status],
    [`Remaining balance, as of ${formatMediumDate(now)}`, money(a.remainingMinor)],
  ];
  const extras = [
    a.waivedMinor > 0 ? `Waived ${money(a.waivedMinor)}` : null,
    a.overpaidMinor > 0 ? `Paid ${money(a.overpaidMinor)} more than was due` : null,
  ].filter((line) => line !== null);
  // No link: a guest's is a credential, and a member's needs signing in.
  const text = ["Ambagan payment acknowledgment", `${status}: ${money(a.amountMinor)}`, ...rows.map(([label, value]) => `${label}: ${value}`), ...extras, NOT_A_RECEIPT].join("\n");

  return (
    <article className="sheet flex max-w-2xl flex-col gap-4 p-5 sm:p-6 print:max-w-none print:border-0 print:p-10">
      {/* No page margin, so the browser prints no header or footer with this page's address. */}
      <style>{"@page{margin:0}"}</style>
      <Letterhead>
        <h1 className="font-display text-title">Payment acknowledgment</h1>
      </Letterhead>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PaymentPill status={a.status} label={status} />
        <p className="font-display text-2xl tabular-nums">{money(a.amountMinor)}</p>
      </div>
      <DetailsList rows={rows} mono={["Statement", "Reference"]} />
      {extras.map((line) => (
        <p key={line} className="font-semibold">
          {line}
        </p>
      ))}
      <p className="text-sm text-muted-foreground">{NOT_A_RECEIPT}</p>
      <div className="flex flex-wrap items-center gap-2 print:hidden">
        {approved ? <ShareText text={text} copy={false} variant="outline" size="default" /> : null}
        <PrintButton />
      </div>
      {privateLink ? <p className="text-sm text-muted-foreground print:hidden">Turn off headers and footers so your private link isn&apos;t printed.</p> : null}
    </article>
  );
}
