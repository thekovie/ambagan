"use client";

import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { PasteReview } from "./paste-review";
import { usePaste, type PasteArgs } from "./use-paste";

/** Fills a new ambag from a pasted bill summary. The text is read here in the browser and is never sent or stored. */
export function PasteBill({ willReplace, ...args }: PasteArgs & { willReplace: boolean }) {
  const paste = usePaste(args);
  const { uid, phase, open, read, checks, busy } = paste;
  const found = read?.bill.people.length ?? 0;

  return (
    <div className="flex flex-col gap-3 rounded-2xl border-2 border-dashed border-input p-4">
      {phase === "filled" ? (
        <>
          <p
            id={`${uid}-anchor`}
            tabIndex={-1}
            className="scroll-mt-20 font-semibold outline-none"
          >
            Filled in from the pasted text. Check each step before you create.
          </p>
          <Button type="button" variant="outline" className="self-start" onClick={paste.lookAgain}>
            Look again
          </Button>
        </>
      ) : (
        <>
          <h3>
            <button type="button" aria-expanded={open} aria-controls={`${uid}-panel`} onClick={() => paste.setOpen(!open)} className="flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-lg text-left">
              <span className="min-w-0 flex-1">
                <span className="block font-display text-lg">
                  Paste a bill <span className="text-muted-foreground">(optional)</span>
                </span>
                {open ? null : <span className="block text-sm text-muted-foreground">From Salo, ChatGPT or a chat</span>}
              </span>
              <ChevronDown className={cn("size-4 shrink-0", open && "rotate-180")} aria-hidden="true" />
            </button>
          </h3>
          <div id={`${uid}-panel`} hidden={!open} className={cn("flex-col gap-3", open && "flex")}>
            {phase === "review" && read ? (
              <PasteReview paste={paste} people={args.people} currentUserId={args.currentUserId} willReplace={willReplace} />
            ) : (
              <>
                <p className="text-sm text-muted-foreground">Paste the text. It&apos;s read on this device. No one is messaged until you create the ambag.</p>
                <Label htmlFor={`${uid}-anchor`}>Bill text</Label>
                <Textarea
                  id={`${uid}-anchor`}
                  value={paste.text}
                  onChange={(e) => paste.setText(e.target.value)}
                  rows={6}
                  autoComplete="off"
                  spellCheck={false}
                  aria-describedby={paste.readError ? `${uid}-error` : undefined}
                />
                {paste.readError ? (
                  <p id={`${uid}-error`} role="alert" className="text-sm font-semibold text-destructive">
                    {paste.readError}
                  </p>
                ) : null}
                <Button type="button" variant="secondary" className="self-start" onClick={paste.readText}>
                  Read it
                </Button>
              </>
            )}
          </div>
        </>
      )}
      {/* Both always mounted, so what appears in them is announced. */}
      <div role="status" className="text-sm font-semibold empty:hidden">
        {phase === "filled" ? paste.refused.map((line) => <p key={line}>{line}</p>) : null}
      </div>
      <p role="status" className="sr-only">
        {busy && phase === "review" ? "Adding friends…" : phase === "review" ? `${found} ${found === 1 ? "name" : "names"} found. ${checks?.total?.message ?? ""}` : ""}
      </p>
    </div>
  );
}
