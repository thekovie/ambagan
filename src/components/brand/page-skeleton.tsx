import { CoinLoader } from "@/components/brand/coin-loader";

/** A block that shimmers while the real content is on its way. */
export function Skeleton({ className }: { className: string }) {
  return <div aria-hidden="true" className={`skeleton ${className}`} />;
}

/**
 * What every page shows while the server prepares it: the coin, then the rough shape of a page (a title and a few
 * sheets), so nothing jumps when the real content arrives.
 */
export function PageSkeleton({ label = "Slicing it up…" }: { label?: string }) {
  return (
    <div aria-busy="true" className="flex flex-col gap-6">
      <CoinLoader label={label} className="py-4" />
      <div aria-hidden="true" className="flex flex-col gap-6">
        <Skeleton className="h-10 w-2/3 max-w-sm" />
        <div className="grid gap-4 sm:grid-cols-2">
          <Skeleton className="h-32" />
          <Skeleton className="h-32" />
        </div>
        <Skeleton className="h-48" />
      </div>
    </div>
  );
}

/** For list pages (ambag, payments, statements): a title, then rows the height of a list row. */
export function ListSkeleton({ label = "Slicing it up…", rows = 4 }: { label?: string; rows?: number }) {
  return (
    <div aria-busy="true" className="flex flex-col gap-6">
      <CoinLoader label={label} className="py-4" />
      <div aria-hidden="true" className="flex flex-col gap-4">
        <Skeleton className="h-10 w-1/2 max-w-xs" />
        {Array.from({ length: rows }, (_, i) => (
          <Skeleton key={i} className="h-24" />
        ))}
      </div>
    </div>
  );
}

/** For the sign-in, invite and shared-link screens, which show one small card. */
export function CardSkeleton({ label = "Just a moment…" }: { label?: string }) {
  return (
    <div aria-busy="true" className="flex flex-col gap-6">
      <CoinLoader label={label} className="py-4" />
      <div aria-hidden="true" className="flex flex-col gap-4">
        <Skeleton className="h-10 w-2/3" />
        <Skeleton className="h-48" />
      </div>
    </div>
  );
}
