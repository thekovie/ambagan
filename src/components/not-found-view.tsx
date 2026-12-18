import Link from "next/link";
import { CoinFrame } from "@/components/coin-frame";
import { buttonVariants } from "@/components/ui/button";

/**
 * The 404: shown for any address that doesn't exist, and also for ones a person isn't allowed to see (a member
 * opening an admin page, a wrong private link), so it reveals nothing. `inShell` drops the full-page frame because the
 * header and dock are already there.
 */
export function NotFoundView({ inShell = false }: { inShell?: boolean }) {
  return (
    <CoinFrame inShell={inShell}>
      <div className="flex max-w-md flex-col gap-3">
        <p className="font-display text-title text-muted-foreground">404</p>
        <h1 className="font-display text-display">That slice went missing</h1>
        <p className="text-muted-foreground">We couldn&apos;t find that page. The link may be old or mistyped, or it may not be yours to see.</p>
      </div>
      <Link href="/" className={buttonVariants({ variant: "candy", size: "lg" })}>
        Take me home
      </Link>
    </CoinFrame>
  );
}
