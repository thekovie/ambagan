"use client";

import { Mail, RefreshCw, Send } from "lucide-react";
import { useActionState } from "react";
import { guardAction } from "@/lib/stale-action";
import { Button } from "@/components/ui/button";
import { toastOnSuccess } from "@/lib/toast";
import {
  resendEmailAction,
  sendQueuedNowAction,
  sendTestEmailAction,
  type EmailActionState,
} from "./actions";

/** Always mounted, so screen readers announce the text when it appears. */
function Result({ state }: { state: EmailActionState }) {
  return (
    <div aria-live="polite" className="empty:hidden">
      {state.error ? <p className="text-sm font-semibold text-destructive">{state.error}</p> : null}
    </div>
  );
}

/** Two admin tools: prove SMTP works, and send whatever is waiting without waiting for the next run. */
export function EmailTools() {
  const [test, testAction, testPending] = useActionState<EmailActionState, FormData>(toastOnSuccess(guardAction(sendTestEmailAction), (s) => s.message ?? null), {});
  const [now, nowAction, nowPending] = useActionState<EmailActionState, FormData>(toastOnSuccess(guardAction(sendQueuedNowAction), (s) => s.message ?? null), {});

  return (
    <div className="grid gap-6 sm:grid-cols-2">
      <form action={testAction} className="flex flex-col items-start gap-3">
        <Button type="submit" disabled={testPending}>
          <Mail data-icon="inline-start" />
          {testPending ? "Sending…" : "Send me a test email"}
        </Button>
        <Result state={test} />
      </form>
      <form action={nowAction} className="flex flex-col items-start gap-3">
        <Button type="submit" variant="secondary" disabled={nowPending}>
          <Send data-icon="inline-start" />
          {nowPending ? "Sending…" : "Send waiting emails now"}
        </Button>
        <Result state={now} />
      </form>
    </div>
  );
}

export function ResendButton({ emailId, label }: { emailId: string; label: string }) {
  const [state, action, pending] = useActionState<EmailActionState, FormData>(toastOnSuccess(guardAction(resendEmailAction), (s) => s.message ?? null), {});
  return (
    <form action={action} className="flex flex-col items-start gap-1">
      <input type="hidden" name="emailId" value={emailId} />
      <Button type="submit" variant="outline" size="sm" disabled={pending}>
        <RefreshCw data-icon="inline-start" />
        Resend<span className="sr-only"> {label}</span>
      </Button>
      <Result state={state} />
    </form>
  );
}
