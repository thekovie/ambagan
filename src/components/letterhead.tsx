import type { ReactNode } from "react";
import { Wordmark } from "@/components/brand/wordmark";
import { cn } from "@/lib/utils";

/** The top of a printed document: the wordmark, then what the document is. */
export function Letterhead({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-wrap items-center justify-between gap-2 border-b border-border pb-4", className)}>
      <Wordmark />
      {children}
    </div>
  );
}

/** Label and value rows; `mono` names the labels whose value is a reference number. */
export function DetailsList({ rows, mono = [] }: { rows: [string, string][]; mono?: string[] }) {
  return (
    <dl className="divide-y divide-border">
      {rows.map(([label, value]) => (
        <div key={label} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-baseline sm:justify-between sm:gap-6">
          <dt className="text-sm font-semibold text-muted-foreground">{label}</dt>
          <dd className={cn("min-w-0 font-bold break-words sm:text-right", mono.includes(label) && "font-mono text-sm")}>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
