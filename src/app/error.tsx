"use client";

import { ErrorView } from "@/components/error-view";
import { errorDigest } from "@/lib/error-digest";

/** Anything outside the member and admin areas (the private link page, sign-in, the home page). */
export default function RootError({ error, retry }: { error: unknown; retry: () => void }) {
  return <ErrorView home="/" digest={errorDigest(error)} onRetry={retry} />;
}
