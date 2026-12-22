"use client";

import { useId } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { parsePesosToMinor } from "@/lib/money";
import { describeMismatch } from "@/lib/payment-mismatch";

export type Rest = "" | "OWED" | "WAIVE";

interface AmountOutcomeProps {
  label: string;
  owedMinor: number;
  currency: string;
  /** Pesos, as typed. */
  value: string;
  onChange: (value: string) => void;
  rest: Rest;
  onRestChange: (rest: Rest) => void;
  /** The two actions post the reason under different names. */
  reasonName: "reason" | "adjustmentNote";
  /** Id of the form's error message, when there is one. */
  errorId?: string;
}

/** The amount that arrived and, when it isn't what is owed, what happens to the difference. Posts `amount` and `rest`. */
export function AmountOutcome({ label, owedMinor, currency, value, onChange, rest, onRestChange, reasonName, errorId }: AmountOutcomeProps) {
  const uid = useId();
  const minor = parsePesosToMinor(value);
  const mismatch = minor && minor !== owedMinor ? describeMismatch(owedMinor, minor, currency) : null;
  const short = mismatch?.kind === "WAIVED_SHORTFALL";
  const needsReason = mismatch && (!short || rest === "WAIVE");

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${uid}-amount`}>{label}</Label>
        <Input
          id={`${uid}-amount`}
          name="amount"
          inputMode="decimal"
          autoComplete="off"
          required
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={errorId && !minor ? true : undefined}
          aria-describedby={errorId}
        />
      </div>
      {short ? (
        <fieldset className="flex flex-col" aria-describedby={errorId}>
          <legend className="text-sm font-bold">{mismatch.consequence}</legend>
          {(
            [
              ["OWED", "The rest is still owed"],
              ["WAIVE", "Waive the rest"],
            ] as const
          ).map(([option, text]) => (
            <label key={option} className="flex min-h-11 cursor-pointer items-center gap-3 font-semibold">
              <input type="radio" name="rest" value={option} checked={rest === option} onChange={() => onRestChange(option)} className="size-5 shrink-0" />
              {text}
            </label>
          ))}
        </fieldset>
      ) : mismatch ? (
        <p className="text-sm font-bold">{mismatch.consequence}</p>
      ) : null}
      {needsReason ? (
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${uid}-reason`}>{short ? "Why waive the rest?" : "Why accept a different amount?"}</Label>
          <Input id={`${uid}-reason`} name={reasonName} required minLength={3} maxLength={200} autoComplete="off" placeholder="e.g. We agreed on this amount" />
        </div>
      ) : null}
    </div>
  );
}
