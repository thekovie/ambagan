"use client";

import { Download, ImageOff } from "lucide-react";
import Image from "next/image";
import { useState } from "react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * A payment QR with its Save button. If the image can't be loaded (the admin removed it, or the file is gone) the person
 * is told what else to do instead of being left looking at an empty, broken box in the middle of paying.
 */
export function QrImage({ src, alt, instead }: { src: string; alt: string; instead: string }) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <p role="note" className="flex max-w-72 items-start gap-2 rounded-xl border border-dashed border-input p-3 text-sm text-muted-foreground">
        <ImageOff className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        The QR code isn&apos;t available right now. {instead}
      </p>
    );
  }
  return (
    <div className="flex flex-col items-start gap-3">
      {/* White backing keeps the code scannable in dark mode. */}
      <Image src={src} alt={alt} width={288} height={288} unoptimized onError={() => setFailed(true)} className="size-72 max-w-full rounded-xl border border-border bg-white object-contain p-3" />
      <a href={`${src}?download=1`} download className={cn(buttonVariants({ variant: "outline" }))}>
        <Download data-icon="inline-start" /> Save QR image
      </a>
      <p className="text-sm text-muted-foreground">Paying on this phone? Save the QR, then open it from your app&apos;s QR scanner.</p>
    </div>
  );
}
