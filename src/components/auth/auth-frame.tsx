import type { ReactNode } from "react";
import { getBrand } from "@/lib/brand";
import { Wordmark } from "@/components/brand/wordmark";

/** Sign-in pages: the tagline above one soft card, on a ground with a few pastel shapes. */
export function AuthFrame({ children }: { children: ReactNode }) {
  const brand = getBrand();
  return (
    <main className="relative grid min-h-dvh place-items-center overflow-hidden px-4 py-10">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0">
        <span className="absolute -left-16 top-10 size-56 rounded-full bg-st-peach opacity-60" />
        <span className="absolute -right-12 top-1/3 size-44 rotate-12 rounded-[2.5rem] bg-st-sky opacity-60" />
        <span className="absolute -bottom-36 left-1/4 size-52 rounded-full bg-st-mint opacity-60" />
      </div>
      <div className="relative w-full max-w-md">
        <div className="mb-7 flex flex-col items-center gap-3 text-center">
          <Wordmark />
          <p className="font-display text-title">{brand.tagline}</p>
          <p className="max-w-[34ch] text-sm text-muted-foreground">{brand.signInDescription}</p>
        </div>
        <div className="sheet p-6 sm:p-8">{children}</div>
        <p className="mx-auto mt-6 max-w-[42ch] text-center text-sm text-muted-foreground">{brand.disclaimer}</p>
        <p className="mt-3 text-center text-sm text-muted-foreground">
          <a href="/privacy" rel="noreferrer" className="inline-flex min-h-11 items-center rounded-full bg-background px-3 font-semibold underline underline-offset-4">
            Privacy policy
          </a>
        </p>
      </div>
    </main>
  );
}
