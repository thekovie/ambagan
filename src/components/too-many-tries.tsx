import { PageTransition } from "@/components/page-transition";

export function TooManyTries() {
  return (
    <PageTransition>
      <section className="sheet mt-4 p-6">
        <h1 className="font-display text-title">Too many tries</h1>
        <p className="mt-2 text-muted-foreground">Please wait a few minutes and try again.</p>
      </section>
    </PageTransition>
  );
}
