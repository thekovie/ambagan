import { RemindForm } from "@/components/remind-form";
import { ShareText } from "@/components/share-text";
import { formatMinor } from "@/lib/money";
import { remindedLine, shareMessage } from "@/lib/share-message";
import type { Debtor } from "@/server/reminders/owes";
import { remindOverdueAction, remindPersonAction } from "./actions";

/** Everyone who still owes anything, with what to send them. Hidden when nobody does. */
export function WhoStillOwes({ debtors, appUrl }: { debtors: Debtor[]; appUrl: string }) {
  if (debtors.length === 0) return null;
  const late = debtors.filter((d) => d.overdueCount > 0).length;

  return (
    <section aria-labelledby="who-owes" className="sheet flex max-w-2xl flex-col gap-4 p-5 sm:p-6">
      <h2 id="who-owes" className="font-display text-title">
        Who still owes ({debtors.length})
      </h2>
      {late > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <RemindForm action={remindOverdueAction} confirmLabel={`Sure? Email ${late} ${late === 1 ? "person" : "people"}`}>
            Email everyone overdue ({late})
          </RemindForm>
        </div>
      ) : null}
      <ul className="flex flex-col gap-3">
        {debtors.map((d) => {
          const message = shareMessage({ name: d.name, isGuest: d.isGuest, dashboardLink: `${appUrl}/dashboard` }, d.statements);
          const facts = [`${d.count} to pay`, d.overdueCount > 0 ? `${d.overdueCount} overdue` : null, remindedLine(d)].filter(Boolean);
          return (
            <li key={d.userId} className="flex flex-col gap-2 rounded-xl bg-muted/60 p-3">
              <div className="flex items-start justify-between gap-4">
                <p className="min-w-0 font-bold break-words">
                  {d.name}
                  {d.isGuest ? " (Guest)" : ""}
                </p>
                <p className="font-display shrink-0 text-lg font-bold tabular-nums">{formatMinor(d.totalMinor, d.currency)}</p>
              </div>
              <p className="text-sm text-muted-foreground">{facts.join(" · ")}</p>
              {d.isActive ? (
                <div className="flex flex-wrap items-center gap-2">
                  {message ? <ShareText text={message} who={d.name} statementIds={d.statements.map((s) => s.id)} /> : null}
                  {d.email ? (
                    <RemindForm action={remindPersonAction} field={{ name: "userId", value: d.userId }}>
                      Email reminder<span className="sr-only"> to {d.name}</span>
                    </RemindForm>
                  ) : null}
                </div>
              ) : (
                <p className="text-sm font-semibold">Deactivated</p>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
