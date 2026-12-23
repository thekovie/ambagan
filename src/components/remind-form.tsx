"use client";

import { Mail } from "lucide-react";
import { useActionState, type ReactNode } from "react";
import type { RequestState } from "@/app/admin/ambag/actions";
import { ConfirmButton } from "@/components/confirm-button";
import { Button } from "@/components/ui/button";
import { guardAction } from "@/lib/stale-action";

interface Props {
  action: (prev: RequestState, formData: FormData) => Promise<RequestState>;
  /** Who it is about, sent with the form. */
  field?: { name: "billId" | "statementId" | "userId"; value: string };
  /** Two presses, for a button that emails several people. */
  confirmLabel?: string;
  children: ReactNode;
}

/** An "email them" button and what came of it. The buttons and answers sit in the caller's wrapping row. */
export function RemindForm({ action, field, confirmLabel, children }: Props) {
  const [state, send, pending] = useActionState<RequestState, FormData>(guardAction(action), {});
  const bulk = confirmLabel !== undefined;
  const label = (
    <>
      <Mail data-icon="inline-start" />
      {pending ? "Sending…" : children}
    </>
  );

  return (
    <>
      <form action={send}>
        {field ? <input type="hidden" name={field.name} value={field.value} /> : null}
        {bulk ? (
          <ConfirmButton size="sm" variant="secondary" disabled={pending} confirmLabel={confirmLabel}>
            {label}
          </ConfirmButton>
        ) : (
          <Button type="submit" size="sm" variant="secondary" disabled={pending}>
            {label}
          </Button>
        )}
      </form>
      {/* A bulk answer can be partly a skip: it is all one status. */}
      <div role="status" className="w-full text-sm font-semibold empty:hidden">
        {state.message ?? (bulk ? state.error : null) ?? null}
      </div>
      {!bulk && state.error ? (
        <p role="alert" className="w-full text-sm font-semibold text-destructive">
          {state.error}
        </p>
      ) : null}
    </>
  );
}
