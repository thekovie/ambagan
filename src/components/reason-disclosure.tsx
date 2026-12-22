"use client";

import { useActionState, useId, type ReactNode } from "react";
import { ConfirmButton } from "@/components/confirm-button";
import { FormError } from "@/components/form-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { keepValues } from "@/lib/keep-values";
import { guardAction } from "@/lib/stale-action";
import { toastOnSuccess } from "@/lib/toast";

interface ReasonDisclosureProps {
  summary: ReactNode;
  action: (prev: { error?: string }, formData: FormData) => Promise<{ error?: string }>;
  toast: string;
  /** Hidden fields posted with the reason. */
  fields: Record<string, string | number>;
  label: string;
  maxLength: number;
  note?: string;
  button: ReactNode;
  confirmLabel: ReactNode;
}

/** A disclosure with a required reason and a two-press button: waiving the rest, and undoing a payment. */
export function ReasonDisclosure({ summary, action: submit, toast, fields, label, maxLength, note, button, confirmLabel }: ReasonDisclosureProps) {
  const [state, action] = useActionState(toastOnSuccess(guardAction(submit), toast), {});
  const uid = useId();
  const errorId = state.error ? `${uid}-error` : undefined;

  return (
    // Same width open or closed, so the link never moves out from under the pointer.
    <details className="min-w-0 grow basis-64">
      <summary className="inline-flex min-h-11 cursor-pointer items-center text-sm font-semibold underline underline-offset-4">{summary}</summary>
      <form action={action} onSubmit={keepValues(action)} className="mt-3 flex max-w-md flex-col gap-3 rounded-xl bg-secondary p-4">
        {Object.entries(fields).map(([name, value]) => (
          <input key={name} type="hidden" name={name} value={value} />
        ))}
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${uid}-reason`}>{label}</Label>
          <Input id={`${uid}-reason`} name="reason" required minLength={3} maxLength={maxLength} autoComplete="off" aria-invalid={errorId ? true : undefined} aria-describedby={errorId} />
        </div>
        {note ? <p className="text-sm text-muted-foreground">{note}</p> : null}
        <FormError id={`${uid}-error`} message={state.error} />
        <div>
          <ConfirmButton variant="secondary" size="sm" className="border-input" confirmLabel={confirmLabel}>
            {button}
          </ConfirmButton>
        </div>
      </form>
    </details>
  );
}
