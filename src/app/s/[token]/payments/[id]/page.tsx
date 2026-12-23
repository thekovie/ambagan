import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageTransition } from "@/components/page-transition";
import { PaymentAcknowledgment } from "@/components/payment-acknowledgment";
import { TooManyTries } from "@/components/too-many-tries";
import { getDb } from "@/server/db/client";
import { getSharedAcknowledgment } from "@/server/payments/acknowledgment";
import { requireShareAccess } from "@/server/share/access";

export const metadata: Metadata = { title: "Payment acknowledgment" };

export default async function SharedAcknowledgmentPage({ params }: PageProps<"/s/[token]/payments/[id]">) {
  const { token, id } = await params;
  const access = await requireShareAccess(token);
  if (!access.ok) {
    if (access.limited) return <TooManyTries />;
    notFound();
  }
  // The statement is the link's own, never one from the address.
  const acknowledgment = getSharedAcknowledgment(getDb(), access.statement.id, id);
  if (!acknowledgment) notFound();

  return (
    <PageTransition>
      <div className="flex flex-col gap-4">
        <Link href={`/s/${token}`} prefetch={false} className="inline-flex min-h-11 items-center self-start text-sm font-semibold text-muted-foreground underline underline-offset-4 print:hidden">
          Back to your ambag
        </Link>
        <PaymentAcknowledgment acknowledgment={acknowledgment} now={new Date()} privateLink />
      </div>
    </PageTransition>
  );
}
