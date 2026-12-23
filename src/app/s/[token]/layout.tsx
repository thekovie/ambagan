import type { Metadata } from "next";
import { headers } from "next/headers";
import type { ReactNode } from "react";
import { Wordmark } from "@/components/brand/wordmark";
import { isMetaCrawler } from "@/lib/crawlers";

// A private link is for one person: keep it out of search engines and never leak it in a Referer header.
export async function generateMetadata(): Promise<Metadata> {
  const userAgent = (await headers()).get("user-agent");
  return {
    title: "Your ambag",
    // Generic on purpose: chat apps store link previews, so no name, amount or bill title goes in them.
    description: "Your share of a bill on ambagan, and how to pay it.",
    // null clears the root layout's noindex too: Meta reads any noindex as a block and shows no card.
    robots: isMetaCrawler(userAgent) ? null : { index: false, follow: false, nocache: true },
    referrer: "same-origin",
  };
}

/** The shell for private-link pages: just the wordmark and one centred column. No sign-in, no navigation. */
export default function ShareLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-dvh">
      <header className="mx-auto flex h-16 max-w-xl items-center px-4 sm:px-6 print:hidden">
        <Wordmark />
      </header>
      <main id="main" className="mx-auto w-full max-w-xl px-4 pb-6 pt-3 sm:px-6 print:p-0">
        {children}
      </main>
      <footer className="mx-auto w-full max-w-xl px-4 pb-16 text-sm text-muted-foreground sm:px-6 print:hidden">
        {/* A plain link with noreferrer: this page's address is a credential, so it must not reach our own logs as a Referer. */}
        <a href="/privacy" rel="noreferrer" className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4">
          Privacy policy
        </a>
      </footer>
    </div>
  );
}
