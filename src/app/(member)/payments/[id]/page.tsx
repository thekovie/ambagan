import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageTransition } from "@/components/page-transition";
import { PaymentAcknowledgment } from "@/components/payment-acknowledgment";
import { requireUser } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { getAcknowledgment } from "@/server/payments/acknowledgment";

export const metadata: Metadata = { title: "Payment acknowledgment" };

export default async function AcknowledgmentPage({ params }: PageProps<"/payments/[id]">) {
  const user = await requireUser();
  const { id } = await params;
  // Ownership is part of the query: someone else's payment is a 404.
  const acknowledgment = getAcknowledgment(getDb(), user.id, id);
  if (!acknowledgment) notFound();

  return (
    <PageTransition>
      <div className="flex flex-col gap-4">
        <Link href={`/statements/${acknowledgment.statementId}`} className="inline-flex min-h-11 items-center self-start text-sm font-semibold text-muted-foreground underline underline-offset-4 print:hidden">
          Back to the statement
        </Link>
        <PaymentAcknowledgment acknowledgment={acknowledgment} now={new Date()} />
      </div>
    </PageTransition>
  );
}
