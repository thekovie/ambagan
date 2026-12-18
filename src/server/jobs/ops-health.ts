import { formatDateTime } from "@/lib/dates";
import { manilaStartOfDay, type JobRun } from "./runner";
import { manilaHour, RECONCILE_HOUR_MANILA } from "./schedule";

/** From this Manila hour a daily job that hasn't succeeded today is late (the run starts at 08:00; an hour of grace). */
export const STALE_AFTER_HOUR_MANILA = RECONCILE_HOUR_MANILA + 1;

export type HealthState = "ok" | "stale" | "overdue" | "failing" | "never";

export interface HealthRow {
  key: "billing" | "backup" | "email";
  label: string;
  state: HealthState;
  /** Where the admin fixes it. */
  href: string;
  linkLabel: string;
  detail: string;
}

export interface JobHealthInput {
  /** The latest run that has finished, either way (a RUNNING run is ignored). */
  latest: JobRun | null;
  lastSuccess: JobRun | null;
}

// Non-breaking spaces keep the date on one line when the detail wraps.
const when = (run: JobRun) => formatDateTime(run.finishedAt ?? run.startedAt).replace(/ /g, "\u00a0");

/**
 * Failing = the latest finished run failed. Never = it has never succeeded. Stale = it's past 09:00 in Manila and
 * nothing has succeeded today, the same day boundary the runner uses to decide a scheduled run is still due.
 */
function jobState({ latest, lastSuccess }: JobHealthInput, now: Date): { state: HealthState; detail: string } {
  const lastOk = lastSuccess ? ` · last OK ${when(lastSuccess)}` : "";
  if (latest?.status === "FAILED") return { state: "failing", detail: `Last run failed${lastOk}` };
  if (!lastSuccess) return { state: "never", detail: "The first run comes with the next daily run" };
  const lateHour = manilaHour(now) >= STALE_AFTER_HOUR_MANILA;
  if (lateHour && lastSuccess.startedAt < manilaStartOfDay(now)) return { state: "stale", detail: `No run today${lastOk}` };
  return { state: "ok", detail: `Last OK ${when(lastSuccess)}` };
}

/** One row per thing worth watching, each linking to the page that fixes it. Pure: callers pass what the database says. */
export function opsHealth(
  input: { billing: JobHealthInput; backup: JobHealthInput; email: { failed: number; stuck: number } },
  now: Date,
): HealthRow[] {
  const { failed, stuck } = input.email;
  const emailDetail = [failed ? `${failed} failed` : null, stuck ? `${stuck} waiting too long` : null].filter(Boolean).join(" · ");
  return [
    { key: "billing", label: "Billing run", href: "/admin/statements", linkLabel: "Statements", ...jobState(input.billing, now) },
    { key: "backup", label: "Backups", href: "/admin/settings#backups", linkLabel: "Settings", ...jobState(input.backup, now) },
    {
      key: "email",
      label: "Emails",
      href: failed ? "/admin/notifications?status=FAILED" : "/admin/notifications",
      linkLabel: "Emails",
      state: failed ? "failing" : stuck ? "overdue" : "ok",
      detail: emailDetail || "All sent",
    },
  ];
}
