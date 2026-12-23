"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { FAILED_MESSAGE } from "@/lib/action-messages";
import { fillBuilder, type AmountsMode, type Fill } from "@/lib/import/fill";
import { guestName, matchNames, type Match } from "@/lib/import/match";
import { readBill } from "@/lib/import/read-bill";
import { checkImport, nicknameFor, type Choice, type ExistingAmbag } from "@/lib/import/review";
import type { ImportBill } from "@/lib/import/types";
import { guardAction } from "@/lib/stale-action";
import type { Participant } from "@/server/bills";
import { rememberNicknamesAction } from "../../members/actions";
import { addGuestInlineAction, type AddGuestState } from "../actions";
import type { AddedGuest } from "../guest-form";

export interface PasteArgs {
  currentUserId: string;
  people: Participant[];
  /** Ambags that aren't cancelled, for the duplicate warning. */
  existing: ExistingAmbag[];
  onGuest: (guest: AddedGuest) => void;
  onFill: (fill: Fill) => void;
  onNickname: (userId: string, alias: string) => void;
}

const add = guardAction<AddGuestState>(addGuestInlineAction, () => ({ error: FAILED_MESSAGE }));

/** The paste panel's state: the text, what was read from it and the admin's answers. Nothing here is posted with the form. */
export function usePaste({ currentUserId, people, existing, onGuest, onFill, onNickname }: PasteArgs) {
  const uid = useId();
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<"text" | "review" | "filled">("text");
  const [read, setRead] = useState<{ bill: ImportBill; matches: Match[] } | null>(null);
  const [choices, setChoices] = useState<Choice[]>([]);
  const [amounts, setAmounts] = useState<AmountsMode | null>(null);
  /** Rows the admin has touched: they stay open. */
  const [opened, setOpened] = useState<ReadonlySet<number>>(new Set());
  /** Rows whose "Remember" was unticked. */
  const [forgotten, setForgotten] = useState<ReadonlySet<number>>(new Set());
  const [readError, setReadError] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ row: number; message: string } | null>(null);
  const [refused, setRefused] = useState<string[]>([]);
  const [busy, startFill] = useTransition();

  // Each change of view takes keyboard focus to the new view, never on the first paint.
  const arrived = useRef(false);
  useEffect(() => {
    if (arrived.current) document.getElementById(`${uid}-anchor`)?.focus();
    arrived.current = true;
  }, [phase, uid]);
  // A guest that couldn't be added: back to that row, once the controls are enabled again.
  useEffect(() => {
    if (failed && !busy) document.getElementById(`${uid}-who-${failed.row}`)?.focus();
  }, [failed, busy, uid]);

  const checks = read ? checkImport({ bill: read.bill, choices, amounts, currentUserId, existing }) : null;

  function readText() {
    const result = readBill(text);
    if (!result.ok) return setReadError(result.message);
    const matches = matchNames(result.bill.people, people, currentUserId);
    setRead({ bill: result.bill, matches });
    setChoices(matches.map((m) => (m.kind === "matched" ? { kind: "person", id: m.id } : null)));
    setAmounts(null);
    setOpened(new Set());
    setForgotten(new Set());
    setReadError(null);
    setFailed(null);
    setPhase("review");
  }

  function choose(row: number, choice: Choice) {
    setChoices((current) => current.map((c, i) => (i === row ? choice : c)));
    setOpened((current) => new Set(current).add(row));
    setFailed(null);
  }

  const openRow = (row: number) => setOpened((current) => new Set(current).add(row));

  function remember(row: number, on: boolean) {
    setForgotten((current) => {
      const next = new Set(current);
      if (on) next.delete(row);
      else next.add(row);
      return next;
    });
  }

  function startOver() {
    setText("");
    setRead(null);
    setRefused([]);
    setFailed(null);
    setPhase("text");
  }

  /** Makes the new guests one at a time, fills the builder, then saves the nicknames. */
  function fill() {
    if (!read) return;
    const { bill } = read;
    const pairs = bill.people.flatMap((person, i) => {
      const userId = forgotten.has(i) ? null : nicknameFor(bill.people, i, choices[i], people);
      return userId ? [{ userId, alias: person.name }] : [];
    });
    setFailed(null);
    setRefused([]);
    startFill(async () => {
      const ids: (string | null)[] = [];
      for (const [row, choice] of choices.entries()) {
        if (choice?.kind !== "guest") {
          ids.push(choice?.kind === "person" ? choice.id : null);
          continue;
        }
        const form = new FormData();
        form.set("name", guestName(bill.people, row));
        const result = await add({}, form);
        const guest = result.guest;
        if (!guest) {
          setFailed({ row, message: result.error ?? FAILED_MESSAGE });
          return;
        }
        onGuest(guest);
        // From now on this row is that person, so pressing again adds only the rest.
        choose(row, { kind: "person", id: guest.id });
        ids.push(guest.id);
      }
      onFill(fillBuilder({ bill, ids, amounts: amounts ?? "full", currentUserId }));
      setPhase("filled");
      if (pairs.length === 0) return;
      try {
        const saved = await rememberNicknamesAction(pairs);
        for (const r of saved.results) if (r.ok) onNickname(r.userId, r.alias);
        setRefused(saved.error ? [saved.error] : saved.results.flatMap((r) => r.message ?? []));
      } catch {
        setRefused(["Couldn't remember those names."]);
      }
    });
  }

  return {
    uid,
    text,
    setText,
    open,
    setOpen,
    phase,
    read,
    choices,
    amounts,
    setAmounts,
    opened,
    forgotten,
    readError,
    failed,
    refused,
    busy,
    checks,
    readText,
    choose,
    openRow,
    remember,
    startOver,
    fill,
    lookAgain: () => setPhase("review"),
  };
}

export type Paste = ReturnType<typeof usePaste>;
