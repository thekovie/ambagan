"use client";

import { useActionState, useId } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { keepValues } from "@/lib/keep-values";
import { guardAction } from "@/lib/stale-action";
import { toastOnSuccess } from "@/lib/toast";
import { setAliasesAction, type MemberActionState } from "./actions";

/** Other names a person goes by, so a pasted bill finds them. */
export function Nicknames({ userId, display, aliases }: { userId: string; display: string; aliases: string[] }) {
  const [state, save] = useActionState<MemberActionState, FormData>(toastOnSuccess(guardAction(setAliasesAction), `Nicknames saved for ${display}`), {});
  const hint = useId();
  const error = useId();

  return (
    <details className="sm:pl-16">
      <summary className="inline-flex min-h-11 cursor-pointer items-center text-sm font-semibold text-muted-foreground underline underline-offset-4 marker:hidden">
        Nicknames{aliases.length > 0 ? ` (${aliases.length})` : null}
        <span className="sr-only"> of {display}</span>
      </summary>
      <form action={save} onSubmit={keepValues(save)} className="mt-2 flex flex-wrap items-center gap-2">
        <input type="hidden" name="userId" value={userId} />
        <p id={hint} className="w-full text-sm text-muted-foreground">
          Separate them with commas. Used to match names when you paste a bill.
        </p>
        <Input
          name="aliases"
          autoComplete="off"
          defaultValue={aliases.join(", ")}
          aria-label={`Nicknames for ${display}`}
          aria-describedby={state.error ? `${hint} ${error}` : hint}
          aria-invalid={state.error ? true : undefined}
          className="w-full sm:w-64"
        />
        <Button type="submit" variant="secondary" size="sm" className="h-12">
          Save nicknames<span className="sr-only"> for {display}</span>
        </Button>
        {state.error ? (
          <p id={error} role="alert" className="w-full text-sm font-semibold text-destructive">
            {state.error}
          </p>
        ) : null}
      </form>
    </details>
  );
}
