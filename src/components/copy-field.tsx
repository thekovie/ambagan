"use client";

import { Check, Copy } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/** Read-only value with a copy button (used to hand an invite link over by chat). */
export function CopyField({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      // Clipboard API blocked (e.g. insecure context): select the text so the user can copy by hand.
      inputRef.current?.select();
      setBlocked(true);
      return;
    }
    setBlocked(false);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex gap-2">
        <Input ref={inputRef} readOnly value={value} aria-label={label} onFocus={(e) => e.currentTarget.select()} className="max-sm:px-2.5 max-sm:tracking-tight" />
        <Button type="button" variant="secondary" onClick={copy} className="h-12 shrink-0 max-sm:px-3!">
          {copied ? <Check data-icon="inline-start" className="max-sm:hidden" /> : <Copy data-icon="inline-start" className="max-sm:hidden" />}
          {copied ? "Copied" : "Copy"}
          <span className="sr-only"> {label}</span>
        </Button>
      </div>
      <p role="status" className={blocked ? "text-sm font-semibold" : "sr-only"}>
        {blocked ? "Copying was blocked. It's selected: press and hold to copy it, or press Ctrl+C or ⌘C." : copied ? `${label} copied` : ""}
      </p>
    </div>
  );
}
