"use client";

import { Check, CircleCheck, CircleHelp, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { billTitle } from "@/lib/import/fill";
import { nicknameFor, sharesDish } from "@/lib/import/review";
import type { ImportBill } from "@/lib/import/types";
import { formatMinor } from "@/lib/money";
import { cn } from "@/lib/utils";
import type { Participant } from "@/server/bills";
import type { Paste } from "./use-paste";

// Neither can be a person's id.
const GUEST = "+guest";
const SKIP = "+skip";
const WRAP = "min-w-0 [overflow-wrap:anywhere]";

interface Props {
  paste: Paste;
  people: Participant[];
  currentUserId: string;
  willReplace: boolean;
}

/** Who each pasted name is, what the text adds up to, and the button that fills the builder. */
export function PasteReview({ paste, people, currentUserId, willReplace }: Props) {
  const { uid, read, checks, busy } = paste;
  if (!read || !checks) return null;
  const { bill } = read;
  const blocker = checks.blockers[0];

  return (
    <fieldset disabled={busy} className="flex min-w-0 flex-col gap-3">
      <legend className="sr-only">Check the pasted bill</legend>
      <h4
        id={`${uid}-anchor`}
        tabIndex={-1}
        className={cn("scroll-mt-20 font-display text-lg outline-none", WRAP)}
      >
        {billTitle(bill.title, bill.date) ?? "Check who’s who"}
      </h4>
      <Lines heading="This bill isn’t finished:" lines={bill.openPoints} />
      <ul className="flex flex-col divide-y divide-border">
        {bill.people.map((_, row) => (
          <PersonRow key={row} row={row} bill={bill} paste={paste} people={people} currentUserId={currentUserId} />
        ))}
      </ul>

      {checks.payments ? (
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-1 font-semibold">Some of this was already paid</legend>
          {(["full", "remaining"] as const).map((mode) => (
            <label key={mode} className="flex min-h-11 cursor-pointer items-center gap-3">
              <input type="radio" name={`${uid}-amounts`} className="size-5 shrink-0 accent-candy" checked={paste.amounts === mode} onChange={() => paste.setAmounts(mode)} />
              <span className={WRAP}>{checks.payments?.[mode]}</span>
            </label>
          ))}
          {checks.payments.note ? <p className="text-sm text-muted-foreground">{checks.payments.note}</p> : null}
        </fieldset>
      ) : null}

      {checks.total ? (
        <p className={cn("flex items-start gap-2 rounded-2xl p-3 font-semibold text-st-ink", checks.total.tone === "ok" ? "bg-st-mint" : "bg-st-butter")}>
          {checks.total.tone === "ok" ? <CircleCheck className="mt-1 size-4 shrink-0" aria-hidden="true" /> : <TriangleAlert className="mt-1 size-4 shrink-0" aria-hidden="true" />}
          <span className={WRAP}>{checks.total.message}</span>
        </p>
      ) : null}
      {[checks.beforeCharges, checks.notInBill, ...checks.notes, ...bill.receiptNotes].map((note, i) =>
        note ? (
          <p key={i} className={cn("text-sm", WRAP)}>
            {note}
          </p>
        ) : null,
      )}
      <Lines heading="Lines we didn’t use" lines={bill.unused} />
      {checks.duplicate ? (
        <p className="flex items-start gap-2 rounded-2xl bg-st-butter p-3 font-semibold text-st-ink">
          <TriangleAlert className="mt-1 size-4 shrink-0" aria-hidden="true" />
          <span className={WRAP}>
            {checks.duplicate.message}{" "}
            <Link href={`/admin/ambag/${checks.duplicate.id}`} target="_blank" prefetch={false} className="py-3 underline underline-offset-4">
              Open it<span className="sr-only"> (opens in a new tab)</span>
            </Link>
          </span>
        </p>
      ) : null}
      {willReplace ? <p className="text-sm font-semibold">Filling in replaces the name, total and split you’ve already put in.</p> : null}

      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="secondary" disabled={blocker !== undefined || busy} aria-describedby={blocker ? `${uid}-blocker` : undefined} onClick={paste.fill}>
          {busy ? "Adding friends…" : "Fill in the ambag"}
        </Button>
        <Button type="button" variant="ghost" onClick={paste.startOver}>
          Start over
        </Button>
      </div>
      {blocker ? (
        <p id={`${uid}-blocker`} className={cn("text-sm text-muted-foreground", WRAP)}>
          {blocker.message}
        </p>
      ) : null}
    </fieldset>
  );
}

function Lines({ heading, lines }: { heading: string; lines: string[] }) {
  if (lines.length === 0) return null;
  return (
    <div className={cn("text-sm", WRAP)}>
      <p className="font-semibold">{heading}</p>
      <ul className="list-disc pl-5 text-muted-foreground">
        {lines.map((line, i) => (
          <li key={i}>{line}</li>
        ))}
      </ul>
    </div>
  );
}

function PersonRow({ row, bill, paste, people, currentUserId }: { row: number; bill: ImportBill; paste: Paste; people: Participant[]; currentUserId: string }) {
  const { uid, choices, checks, failed } = paste;
  const person = bill.people[row];
  const match = paste.read!.matches[row];
  const choice = choices[row];
  const label = (p: Participant) => (p.id === currentUserId ? "You" : p.name);
  const chosen = choice?.kind === "person" ? people.find((p) => p.id === choice.id) : undefined;
  const target = chosen ? label(chosen) : choice?.kind === "guest" ? "New guest" : choice?.kind === "skip" ? "Left out" : null;
  const twice = checks?.blockers.find((b) => b.code === "twice" && b.rows.includes(row));
  const missing = !bill.items && person.amountMinor === null;
  const expanded = match.kind !== "matched" || paste.opened.has(row) || Boolean(twice) || missing;
  const suggestion = match.kind === "suggested" && chosen?.id !== match.id ? people.find((p) => p.id === match.id) : undefined;
  const remembers = nicknameFor(bill.people, row, choice, people) !== null;
  const select = `${uid}-who-${row}`;
  const passesOn = choice?.kind === "skip" && sharesDish(bill, choices, row);
  const [Icon, state] = twice || missing ? [TriangleAlert, "Check this one"] : choice ? [Check, "Chosen"] : [CircleHelp, "Needs a choice"];

  return (
    <li className="flex flex-col gap-2 py-3">
      <div className="flex items-start gap-2">
        <Icon className="mt-1 size-4 shrink-0" aria-hidden="true" />
        <p className={cn("flex-1 font-semibold", WRAP)}>
          <span className="sr-only">{state}: </span>
          {person.name}
          {bill.items ? ` · ${person.dishes ?? 0} ${person.dishes === 1 ? "dish" : "dishes"}` : null}
          {target ? ` → ${target}` : null}
        </p>
        {bill.items ? null : <span className="shrink-0 font-bold tabular-nums">{person.amountMinor === null ? "No amount" : formatMinor(person.amountMinor, "PHP")}</span>}
      </div>
      {expanded ? (
        <div className="flex flex-col gap-2 pl-6">
          {suggestion ? (
            <div className="flex flex-wrap items-center gap-2">
              <p className={WRAP}>Is this {suggestion.id === currentUserId ? "you" : suggestion.name}?</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  paste.choose(row, { kind: "person", id: suggestion.id });
                  document.getElementById(select)?.focus();
                }}
              >
                Yes<span className="sr-only">, {person.name} is {label(suggestion)}</span>
              </Button>
            </div>
          ) : null}
          <label htmlFor={select} className="text-sm font-semibold">
            Who is this?<span className="sr-only"> ({person.name})</span>
          </label>
          <NativeSelect
            id={select}
            aria-describedby={passesOn ? `${select}-note` : undefined}
            // Only reached through "Change", which this takes the place of.
            autoFocus={match.kind === "matched" && paste.opened.has(row)}
            value={choice?.kind === "person" ? choice.id : choice?.kind === "guest" ? GUEST : choice?.kind === "skip" ? SKIP : ""}
            onChange={(e) => {
              const value = e.target.value;
              paste.choose(row, value === GUEST ? { kind: "guest" } : value === SKIP ? { kind: "skip" } : { kind: "person", id: value });
            }}
          >
            <option value="" disabled>
              Choose…
            </option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {label(p)}
              </option>
            ))}
            <option value={GUEST}>Add as a new guest</option>
            <option value={SKIP}>Leave out</option>
          </NativeSelect>
          {passesOn ? (
            <p id={`${select}-note`} className={cn("text-sm font-semibold", WRAP)}>
              {person.name} shared a dish. Their part will be split among the others who had it.
            </p>
          ) : null}
          {remembers ? (
            <label className="flex min-h-11 cursor-pointer items-center gap-3">
              <input type="checkbox" className="size-5 shrink-0 accent-candy" checked={!paste.forgotten.has(row)} onChange={(e) => paste.remember(row, e.target.checked)} />
              <span className={WRAP}>Remember “{person.name}” for next time</span>
            </label>
          ) : null}
          {twice ? <p className={cn("text-sm font-semibold", WRAP)}>{twice.message}</p> : null}
          {failed?.row === row ? (
            <p role="alert" className="text-sm font-semibold text-destructive">
              {failed.message}
            </p>
          ) : null}
        </div>
      ) : (
        <Button type="button" variant="ghost" size="sm" className="-mr-4 self-end" onClick={() => paste.openRow(row)}>
          Change<span className="sr-only"> who {person.name} is</span>
        </Button>
      )}
    </li>
  );
}
