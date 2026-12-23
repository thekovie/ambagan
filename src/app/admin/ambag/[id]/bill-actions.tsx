"use client";

import { Check, Copy, Link2, Mail, TriangleAlert } from "lucide-react";
import { useActionState } from "react";
import { ConfirmButton } from "@/components/confirm-button";
import { Button } from "@/components/ui/button";
import { CopyField } from "@/components/copy-field";
import { RemindForm } from "@/components/remind-form";
import { ShareText } from "@/components/share-text";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FAILED_MESSAGE } from "@/lib/action-messages";
import { guardAction } from "@/lib/stale-action";
import { useCopy } from "@/lib/use-copy";
import { remindStatementAction } from "@/app/admin/statements/actions";
import { addGuestEmailAction, cancelBillAction, replaceLinkAction, type CancelBillState, type RequestState } from "../actions";

interface ShareActionsProps {
  billId: string;
  statementId: string;
  name: string;
  url: string;
  /** A ready-to-send chat message that includes the link; null when there is nothing to say. */
  message: string | null;
  /** Only while the share is still unpaid: a settled or cancelled share has nothing left to send. */
  open: boolean;
  userId: string;
  /** Their real email, or null for a friend who has none (guests may start without one). */
  email: string | null;
  isGuest: boolean;
}

/** Share or copy a ready-made chat message, copy this person's link, email them, or replace the link if it went to the wrong chat. */
const guardedCancel = guardAction<CancelBillState>(cancelBillAction, () => ({ error: FAILED_MESSAGE }));

export function ShareActions({ billId, statementId, name, url, message, open, userId, email, isGuest }: ShareActionsProps) {
  const { result: copied, copy } = useCopy();
  const [state, replace] = useActionState<CancelBillState, FormData>(guardAction(replaceLinkAction), {});

  return (
    <div className="flex flex-wrap items-center gap-2">
      {message ? <ShareText text={message} who={name} statementIds={open ? [statementId] : undefined} variant={open ? "secondary" : "ghost"} /> : null}
      <Button type="button" size="sm" variant={open ? "secondary" : "ghost"} onClick={() => copy(url)}>
        {copied === "copied" ? <Check data-icon="inline-start" /> : <Link2 data-icon="inline-start" />}
        {copied === "copied" ? "Copied" : "Copy link"}
        <span className="sr-only"> for {name}</span>
      </Button>
      <span role="status" className="sr-only">
        {copied === "copied" ? `Link for ${name} copied` : copied === "blocked" ? "Couldn't copy automatically. The link is shown below to copy by hand." : ""}
      </span>
      {copied === "blocked" ? (
        <div className="flex w-full flex-col gap-2 rounded-xl bg-secondary p-3">
          <p className="text-sm font-bold">Your browser blocked copying. Select and copy it here instead:</p>
          <CopyField value={url} label={`Link for ${name}`} />
        </div>
      ) : null}
      {open ? <RequestControls billId={billId} statementId={statementId} name={name} userId={userId} email={email} isGuest={isGuest} /> : null}
      <form action={replace} className={open ? "w-full" : undefined}>
        <input type="hidden" name="billId" value={billId} />
        <input type="hidden" name="statementId" value={statementId} />
        <ConfirmButton size="sm" variant="ghost" confirmLabel={<>Sure? The old link stops working<span className="sr-only"> for {name}</span></>}>
          <Copy data-icon="inline-start" />
          Regenerate private link<span className="sr-only"> for {name}</span>
        </ConfirmButton>
      </form>
      {state.error ? (
        <p role="alert" className="w-full text-sm font-semibold text-destructive">
          {state.error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Email this person their payment request now. A friend with an email gets one button; a guest with none gets a small
 * form to add an address (they stay a guest) and the request goes out in the same step.
 */
function RequestControls({ billId, statementId, name, userId, email, isGuest }: { billId: string; statementId: string; name: string; userId: string; email: string | null; isGuest: boolean }) {
  const [added, addAction, adding] = useActionState<RequestState, FormData>(guardAction(addGuestEmailAction), {});

  return (
    <>
      {email ? (
        <RemindForm action={remindStatementAction} field={{ name: "statementId", value: statementId }}>
          Email reminder<span className="sr-only"> to {name}</span>
        </RemindForm>
      ) : isGuest ? (
        <details className="w-full [&[open]>summary]:mb-2">
          <summary className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-semibold underline underline-offset-4">
            <Mail className="size-4" aria-hidden="true" /> Add their email to send this by email
            <span className="sr-only"> for {name}</span>
          </summary>
          <form action={addAction} className="flex flex-wrap items-center gap-2">
            <input type="hidden" name="billId" value={billId} />
            <input type="hidden" name="statementId" value={statementId} />
            <input type="hidden" name="userId" value={userId} />
            <Input name="email" type="email" inputMode="email" autoComplete="off" required placeholder="name@example.com" aria-label={`Email for ${name}`} className="w-full sm:w-64" />
            <Button type="submit" size="sm" variant="secondary" disabled={adding} className="h-12">
              {adding ? "Sending…" : "Save and email"}
            </Button>
          </form>
        </details>
      ) : null}
      <div role="status" aria-live="polite" className="w-full text-sm font-semibold empty:hidden">
        {added.message ?? null}
      </div>
      {added.error ? (
        <p role="alert" className="w-full text-sm font-semibold text-destructive">
          {added.error}
        </p>
      ) : null}
    </>
  );
}

/** Cancels the whole ambag, with a reason. Refused (and says why) if anyone has paid or reported paying. */
export function CancelBillForm({ billId }: { billId: string }) {
  const [state, action] = useActionState<CancelBillState, FormData>(guardedCancel, {});
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="billId" value={billId} />
      <div className="flex flex-col gap-2">
        <Label htmlFor="cancel-reason">Why are you cancelling it?</Label>
        <Input id="cancel-reason" name="reason" required minLength={3} maxLength={200} autoComplete="off" placeholder="Wrong total, will redo it" aria-invalid={state.error ? true : undefined} aria-describedby={state.error ? "cancel-error" : undefined} />
      </div>
      {state.error ? (
        <p id="cancel-error" role="alert" className="flex items-start gap-2 text-sm font-semibold text-destructive">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          {state.error}
        </p>
      ) : null}
      <div>
        <ConfirmButton variant="destructive" size="sm" confirmLabel="Sure? Cancel this ambag">
          Cancel this ambag
        </ConfirmButton>
      </div>
    </form>
  );
}
