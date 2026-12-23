"use client";

import { Check, MessageSquareText, Share2 } from "lucide-react";
import { useSyncExternalStore } from "react";
import { markMessagedAction } from "@/app/admin/statements/actions";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useCopy } from "@/lib/use-copy";

// Only the browser knows whether it can share, so the server renders no button and it appears after mount.
const never = () => () => {};
const canShareHere = () => typeof navigator.share === "function";

interface Props {
  text: string;
  /** Read after the button names when several of these are on one page. */
  who?: string;
  /** Statements a message about money owed lists: each is noted as messaged once it is copied or shared. */
  statementIds?: string[];
  /** False for a Share button alone: Copy message then appears only where sharing is missing or has failed. */
  copy?: boolean;
  variant?: "secondary" | "ghost" | "outline";
  size?: "sm" | "default";
}

/** Share through the phone's share sheet where there is one, or copy. Buttons sit in the caller's wrapping row. */
export function ShareText({ text, who, statementIds, copy = true, variant = "secondary", size = "sm" }: Props) {
  const canShare = useSyncExternalStore(never, canShareHere, () => false);
  const { result, copy: copyToClipboard } = useCopy();
  const forWho = who ? <span className="sr-only"> for {who}</span> : null;

  // Never awaited: noting it must not delay or fail the copy.
  const sent = () => {
    if (statementIds?.length) void markMessagedAction(statementIds).catch(() => {});
  };
  async function copyText() {
    if (await copyToClipboard(text)) sent();
  }
  function share() {
    // Called straight from the click: the browser refuses a share that isn't a direct result of one.
    navigator.share({ text }).then(sent, (error: unknown) => {
      if ((error as { name?: string } | null)?.name !== "AbortError") void copyText();
    });
  }

  return (
    <>
      {canShare ? (
        <Button type="button" size={size} variant={variant} onClick={share}>
          <Share2 data-icon="inline-start" />
          Share{forWho}
        </Button>
      ) : null}
      {copy || !canShare || result ? (
        <Button type="button" size={size} variant={variant} onClick={copyText}>
          {result === "copied" ? <Check data-icon="inline-start" /> : <MessageSquareText data-icon="inline-start" />}
          {result === "copied" ? "Copied" : "Copy message"}
          {forWho}
        </Button>
      ) : null}
      <span role="status" className="sr-only">
        {result === "copied" ? `Message${who ? ` for ${who}` : ""} copied` : result === "blocked" ? "Couldn't copy automatically. The message is shown below to copy by hand." : ""}
      </span>
      {result === "blocked" ? (
        <div className="flex w-full flex-col gap-2 rounded-xl bg-secondary p-3">
          <p className="text-sm font-bold">Your browser blocked copying. Select and copy it here instead:</p>
          <Textarea readOnly value={text} aria-label={who ? `Message for ${who}` : "Message"} onFocus={(e) => e.currentTarget.select()} className="min-h-28" />
        </div>
      ) : null}
    </>
  );
}
