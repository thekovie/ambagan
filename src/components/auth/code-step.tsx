"use client";

import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { guardAction } from "@/lib/stale-action";
import { requestLoginCode, verifyLoginCode, type VerifyState } from "@/app/(auth)/login/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const CODE_LENGTH = 6;

function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** Step two of signing in: type or paste the emailed code. Shared by the sign-in page and the invitation page. */
export function CodeStep({ email, next, resendIn, onChangeEmail }: { email: string; next?: string; resendIn: number; onChangeEmail?: () => void }) {
  const [state, verify, checking] = useActionState<VerifyState, FormData>(guardAction(verifyLoginCode), {});
  const [code, setCode] = useState("");
  const [secondsLeft, setSecondsLeft] = useState(resendIn);
  const [resendNote, setResendNote] = useState<{ error?: string; sent?: boolean }>({});
  const [resending, startResend] = useTransition();
  const [, startVerify] = useTransition();
  const inputRef = useRef<HTMLInputElement>(null);
  const busy = checking || Boolean(state.url);

  useEffect(() => inputRef.current?.focus(), []);
  // Finish in a real browser navigation: Auth.js sets the session cookie on that response.
  useEffect(() => {
    if (state.url) window.location.assign(state.url);
  }, [state.url]);
  // A wrong code is cleared and the cursor put back, so the next try is one paste away.
  const [seen, setSeen] = useState(state);
  if (state !== seen) {
    setSeen(state);
    if (state.error) setCode("");
  }
  useEffect(() => {
    if (state.error) inputRef.current?.focus();
  }, [state]);
  useEffect(() => {
    if (secondsLeft <= 0) return;
    const timer = setTimeout(() => setSecondsLeft((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [secondsLeft]);

  function fields(value: string): FormData {
    const data = new FormData();
    data.set("email", email);
    data.set("code", value);
    if (next) data.set("next", next);
    return data;
  }

  function onChange(raw: string) {
    const digits = raw.replace(/\D/g, "").slice(0, CODE_LENGTH);
    setCode(digits);
    if (digits.length === CODE_LENGTH) startVerify(() => verify(fields(digits)));
  }

  function resend() {
    startResend(async () => {
      const data = new FormData();
      data.set("email", email);
      if (next) data.set("next", next);
      const result = await guardAction(requestLoginCode)({}, data);
      if (result.error) return setResendNote({ error: result.error });
      setSecondsLeft(result.resendIn ?? 60);
      setResendNote({ sent: true });
    });
  }

  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 className="font-display text-display">Check your email</h1>
        <p className="mt-3 text-muted-foreground">
          We sent a 6-digit code to <strong className="text-foreground">{email}</strong>.
        </p>
      </div>
      <form action={verify} className="flex flex-col gap-5">
        <input type="hidden" name="email" value={email} />
        {next ? <input type="hidden" name="next" value={next} /> : null}
        <div className="flex flex-col gap-2">
          <Label htmlFor="code">Code</Label>
          <Input
            ref={inputRef}
            id="code"
            name="code"
            value={code}
            onChange={(event) => onChange(event.target.value)}
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]*"
            required
            disabled={busy}
            className="text-center text-2xl tracking-[0.4em]"
            aria-invalid={state.error ? true : undefined}
            aria-describedby={state.error ? "code-error" : undefined}
          />
          {state.error ? (
            <p id="code-error" role="alert" className="text-sm font-semibold text-destructive">
              {state.error}
            </p>
          ) : null}
        </div>
        <Button type="submit" variant="candy" size="lg" disabled={busy || code.length < CODE_LENGTH} className="w-full">
          {busy ? "Checking…" : "Sign in"}
        </Button>
      </form>
      <div className="flex flex-col items-start gap-2 text-sm">
        {secondsLeft > 0 ? (
          <p className="text-muted-foreground">Send a new code in {clock(secondsLeft)}</p>
        ) : (
          <Button type="button" variant="link" size="sm" disabled={resending} onClick={resend} className="px-0">
            {resending ? "Sending…" : "Send a new code"}
          </Button>
        )}
        <p role="status" className={`empty:hidden ${resendNote.error ? "font-semibold text-destructive" : "text-muted-foreground"}`}>
          {resendNote.error ?? (resendNote.sent ? "A new code is on its way." : null)}
        </p>
        {onChangeEmail ? (
          <Button type="button" variant="link" size="sm" onClick={onChangeEmail} className="px-0">
            Use a different email
          </Button>
        ) : null}
        <p className="text-muted-foreground">The email also has a link if you&apos;d rather tap it.</p>
      </div>
    </div>
  );
}
