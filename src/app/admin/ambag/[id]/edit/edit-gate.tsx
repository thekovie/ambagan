"use client";

import Link from "next/link";
import { unstable_isUnrecognizedActionError } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { STALE_MESSAGE } from "@/lib/action-messages";
import { claimEditLockAction, releaseEditLockAction, type LockState } from "./actions";

const HEARTBEAT_MS = 60_000;

/**
 * Holds the edit lock while the form is open, and shows the form only once it is held. Friends opening the ambag
 * meanwhile are told it is being updated and can't send. The claim runs here, in the browser, never while the page
 * renders (a prefetch or a strict-mode double render must not take it). A closed tab simply stops renewing: the lock
 * runs out by itself.
 */
export function EditGate({ billId, children }: { billId: string; children: ReactNode }) {
  const [lock, setLock] = useState<LockState | null>(null);
  const [opened, setOpened] = useState(false);

  useEffect(() => {
    async function claim() {
      try {
        const next = await claimEditLockAction(billId);
        if (next.ok) setOpened(true);
        setLock(next);
      } catch (e) {
        setLock({ ok: false, message: unstable_isUnrecognizedActionError(e) ? STALE_MESSAGE : "Couldn't reach the server to hold your place. Check your connection." });
      }
    }
    const beat = () => {
      if (document.visibilityState === "visible") void claim();
    };
    void claim();
    const timer = setInterval(beat, HEARTBEAT_MS);
    const onShow = (event: PageTransitionEvent) => event.persisted && beat();
    document.addEventListener("visibilitychange", beat);
    window.addEventListener("pageshow", onShow);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", beat);
      window.removeEventListener("pageshow", onShow);
      void releaseEditLockAction(billId).catch(() => {});
    };
  }, [billId]);

  if (lock === null) return <p role="status" className="text-muted-foreground">Getting this ambag ready to edit…</p>;
  return (
    <>
      {lock.ok ? null : (
        <p role="alert" className="rounded-2xl bg-st-butter p-4 font-semibold text-st-ink">
          {lock.message}{" "}
          <Link href={`/admin/ambag/${billId}`} className="underline underline-offset-4">
            Back to the ambag
          </Link>
        </p>
      )}
      {/* Once the form has been shown it stays: a failed renewal must not throw away what was typed. */}
      {opened ? children : null}
    </>
  );
}
