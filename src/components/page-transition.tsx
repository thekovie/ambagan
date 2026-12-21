import { ViewTransition, type ReactNode } from "react";

/**
 * Wrap a page's content in this (in the page.tsx itself: layouts persist, so their enter never fires). The new page
 * fades in with a small rise on a route change (`.page-in`, globals.css); refreshes and Suspense reveals stay still.
 */
export function PageTransition({ children }: { children: ReactNode }) {
  return (
    <ViewTransition enter="page-in" exit="none" default="none">
      {children}
    </ViewTransition>
  );
}
