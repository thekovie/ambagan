import { ArrowRight, Check, Clock, Minus, TriangleAlert, X, type LucideIcon } from "lucide-react";
import Link from "next/link";
import type { HealthRow, HealthState } from "@/server/jobs/ops-health";

// Icon + word, never colour alone.
const META: Record<HealthState, { word: string; Icon: LucideIcon }> = {
  ok: { word: "OK", Icon: Check },
  stale: { word: "Stale", Icon: TriangleAlert },
  overdue: { word: "Overdue", Icon: Clock },
  failing: { word: "Failing", Icon: X },
  never: { word: "Not run yet", Icon: Minus },
};

/** The admin's check that the background jobs and emails are working, each row linking to where it's fixed. */
export function OpsHealthCard({ rows }: { rows: HealthRow[] }) {
  return (
    <section aria-labelledby="health" className="flex max-w-2xl flex-col gap-2">
      <h2 id="health" className="font-display text-title">
        System health
      </h2>
      <ul className="divide-y divide-border">
        {rows.map((row) => {
          const { word, Icon } = META[row.state];
          return (
            <li key={row.key}>
              <Link href={row.href} className="flex min-h-14 items-center justify-between gap-4 py-2 hover:bg-muted/60">
                <span className="flex items-center gap-3">
                  <Icon className="size-5 shrink-0" aria-hidden="true" />
                  <span>
                    <span className="block font-semibold">{row.label}</span>
                    <span className="block text-sm text-muted-foreground">
                      <span className="font-bold text-foreground">{word}</span> · {row.detail}
                    </span>
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-2 text-sm font-semibold">
                  {row.linkLabel}
                  <ArrowRight className="size-4 text-muted-foreground" aria-hidden="true" />
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
