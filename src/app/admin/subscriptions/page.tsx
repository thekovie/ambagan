import type { Metadata } from "next";
import { requireAdmin } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { listMethodsForStatement, pickableMethods } from "@/server/payments/methods";
import { listSubscriptions } from "@/server/subscriptions/service";
import { SubscriptionForm } from "./subscription-form";
import { PageTransition } from "@/components/page-transition";

export const metadata: Metadata = { title: "Plans" };

export default async function SubscriptionsPage() {
  await requireAdmin();
  const db = getDb();
  const plans = listSubscriptions(db);
  const methods = pickableMethods(db);

  return (
    <PageTransition>
      <div className="flex flex-col gap-8">
        <header>
          <h1 className="font-display text-display">Plans</h1>
          <p className="mt-3 text-muted-foreground">
            Each plan is one shared subscription. Fees and dates here apply to statements issued from now on; statements
            already issued never change.
          </p>
        </header>

        <div className="flex max-w-3xl flex-col gap-6">
          {plans.map((plan) => (
            <section key={plan.id} aria-labelledby={`plan-${plan.id}`} className="sheet p-5 sm:p-6 flex flex-col gap-5">
              <div>
                <h2 id={`plan-${plan.id}`} className="font-display text-title">
                  {plan.name}
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  <span className="font-mono">{plan.refPrefix}</span> · {plan.activeMembers}{" "}
                  {plan.activeMembers === 1 ? "active member" : "active members"} · {plan.currency}
                </p>
              </div>
              <SubscriptionForm
                subscription={{
                  id: plan.id,
                  name: plan.name,
                  refPrefix: plan.refPrefix,
                  feeMinor: plan.feeMinor,
                  issueDay: plan.issueDay,
                  dueDay: plan.dueDay,
                  paymentInstructions: plan.paymentInstructions,
                  isActive: plan.isActive,
                  penaltyMinor: plan.penaltyMinor,
                  penaltyEveryDays: plan.penaltyEveryDays,
                  penaltyCapMinor: plan.penaltyCapMinor,
                  methodIds: listMethodsForStatement(db, { billId: null, subscriptionId: plan.id }).map((m) => m.id),
                }}
                methods={methods}
              />
            </section>
          ))}

          <section aria-labelledby="new-plan" className="sheet p-5 sm:p-6 flex flex-col gap-5">
            <h2 id="new-plan" className="font-display text-title">
              Add another plan
            </h2>
            <SubscriptionForm methods={methods} />
          </section>
        </div>
      </div>
    </PageTransition>
  );
}
