"use client";

import Link from "next/link";
import { cn } from "@/lib/utils";
import { CoinFrame } from "@/components/coin-frame";
import { Button, buttonVariants } from "@/components/ui/button";

interface ErrorViewProps {
  /** Drops the full-page frame because the header and dock are already there. */
  inShell?: boolean;
  /** Where the second button goes: a role's home, or "/" outside the shells. */
  home: string;
  /** The reference to quote when asking for help. Never the error's message: that can hold private details. */
  digest?: string;
  onRetry: () => void;
}

/** The error page: what went wrong in plain words, a way to try again, and a way out. */
export function ErrorView({ inShell = false, home, digest, onRetry }: ErrorViewProps) {
  return (
    <CoinFrame inShell={inShell}>
      <div role="alert" className="flex max-w-md flex-col gap-3">
        <h1 className="font-display text-display">Something went wrong</h1>
        <p className="text-muted-foreground">This page didn&apos;t load. Try again, or head home.</p>
        {digest ? <p className="text-sm text-muted-foreground">Reference: <span className="font-mono">{digest}</span></p> : null}
      </div>
      <div className="flex flex-wrap justify-center gap-3">
        <Button type="button" variant="candy" size="lg" onClick={onRetry}>
          Try again
        </Button>
        <Link href={home} className={cn(buttonVariants({ variant: "outline", size: "lg" }))}>
          {home === "/" ? "Take me home" : "Go to dashboard"}
        </Link>
      </div>
    </CoinFrame>
  );
}
