import { Lock } from "lucide-react";
import type { EditStatus } from "@/server/bills";

/** Shown above the statement while the admin is editing the ambag. The page re-renders when the lock ends. */
export function EditLockBanner({ edit }: { edit: EditStatus }) {
  if (!edit.locked) return null;
  return (
    <p role="status" className="flex items-start gap-3 rounded-2xl bg-st-butter p-4 font-semibold text-st-ink">
      <Lock className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
      {edit.by} is updating this ambag. Sending is paused for a moment.
    </p>
  );
}
