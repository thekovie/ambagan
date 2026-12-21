"use client";

import { useActionState, type ReactNode } from "react";
import { guardAction } from "@/lib/stale-action";
import { CodeStep } from "@/components/auth/code-step";
import { Button } from "@/components/ui/button";
import type { LoginState } from "../../login/actions";
import { acceptInvite } from "./actions";

interface InviteAcceptProps {
  token: string;
  header?: ReactNode;
  children?: ReactNode;
  /** Shown instead of the form when the invitation is already used; the page renders this component for that case too, so the code step survives the refresh that accepting causes. */
  used?: ReactNode;
}

/** The invitation's accept button; once accepted it turns into the sign-in code step for the invited address (fixed). */
export function InviteAccept({ token, header, children, used }: InviteAcceptProps) {
  const [state, action, pending] = useActionState<LoginState, FormData>(guardAction<LoginState>(() => acceptInvite(token)), {});
  if (state.step === "code" && state.email) return <CodeStep email={state.email} resendIn={state.resendIn ?? 0} />;
  if (used) return used;

  return (
    <div className="flex flex-col gap-8">
      {header}
      <form action={action} className="flex flex-col gap-3">
        <Button type="submit" variant="candy" size="lg" disabled={pending} className="w-full">
          {pending ? "Sending…" : "Accept and email me a code"}
        </Button>
        {state.error ? (
          <p role="alert" className="text-sm font-semibold text-destructive">
            {state.error}
          </p>
        ) : null}
        {children}
      </form>
    </div>
  );
}
