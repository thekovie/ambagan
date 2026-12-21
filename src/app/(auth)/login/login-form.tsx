"use client";

import { ArrowRight } from "lucide-react";
import { useActionState, useState } from "react";
import { guardAction } from "@/lib/stale-action";
import { CodeStep } from "@/components/auth/code-step";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { requestLoginCode, type LoginState } from "./actions";

export function LoginForm({ next }: { next?: string }) {
  const [state, action, pending] = useActionState<LoginState, FormData>(guardAction(requestLoginCode), {});
  // "Use a different email" hides the code step for this result only; the next request replaces `state` and shows it again.
  const [dismissed, setDismissed] = useState<LoginState | null>(null);

  if (state.step === "code" && state.email && state !== dismissed) {
    return <CodeStep email={state.email} next={state.next} resendIn={state.resendIn ?? 0} onChangeEmail={() => setDismissed(state)} />;
  }

  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 className="font-display text-display">Sign in</h1>
        <p className="mt-3 text-muted-foreground">Use the email you were invited with. We&apos;ll email you a 6-digit code.</p>
      </div>
      <form action={action} className="flex flex-col gap-5">
        {next ? <input type="hidden" name="next" value={next} /> : null}
        <div className="flex flex-col gap-2">
          <Label htmlFor="email">Email</Label>
          <Input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            inputMode="email"
            enterKeyHint="send"
            autoCapitalize="none"
            required
            defaultValue={state.email}
            // Back from the code step: put focus where the person continues, not on <body>.
            autoFocus={Boolean(state.email)}
            placeholder="you@example.com"
            aria-invalid={state.error ? true : undefined}
            aria-describedby={state.error ? "email-error" : undefined}
          />
          {state.error ? (
            <p id="email-error" role="alert" className="text-sm font-semibold text-destructive">
              {state.error}
            </p>
          ) : null}
        </div>
        <Button type="submit" variant="candy" size="lg" disabled={pending} className="w-full">
          {pending ? "Sending…" : "Email me a code"}
          {pending ? null : <ArrowRight data-icon="inline-end" />}
        </Button>
      </form>
    </div>
  );
}
