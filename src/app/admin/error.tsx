"use client";

import { ErrorView } from "@/components/error-view";
import { HOME } from "@/components/shell/nav";
import { errorDigest } from "@/lib/error-digest";

/** An error inside the admin area keeps the header and dock instead of replacing them. */
export default function AdminError({ error, retry }: { error: unknown; retry: () => void }) {
  return <ErrorView inShell home={HOME.admin} digest={errorDigest(error)} onRetry={retry} />;
}
