import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { emailHealth } from "@/server/email/queue";
import { opsHealth, type JobHealthInput } from "@/server/jobs/ops-health";
import { lastSuccessfulRun, latestFinishedRun } from "@/server/jobs/runner";
import { createTestDb } from "./helpers/db";

const manila = (iso: string) => new Date(`${iso}+08:00`);
let db: Db;
beforeEach(() => {
  db = createTestDb();
});

function run(job: string, status: "RUNNING" | "SUCCEEDED" | "FAILED", startedAt: Date, finishedAt: Date | null = startedAt) {
  return db.insert(s.jobRuns).values({ job, trigger: "SCHEDULED", status, startedAt, finishedAt: status === "RUNNING" ? null : finishedAt }).returning().get();
}
const input = (job: string): JobHealthInput => ({ latest: latestFinishedRun(db, job), lastSuccess: lastSuccessfulRun(db, job) });
const email = { failed: 0, stuck: 0 };
const state = (now: Date, job = "daily-reconcile", e = email) => opsHealth({ billing: input(job), backup: input(job), email: e }, now)[0].state;

describe("lastSuccessfulRun", () => {
  it("returns the latest SUCCEEDED run by finish time, ignoring failed and running ones", () => {
    run("j", "SUCCEEDED", manila("2026-10-01T08:00:00"));
    const latest = run("j", "SUCCEEDED", manila("2026-10-02T08:00:00"));
    run("j", "FAILED", manila("2026-10-03T08:00:00"));
    run("j", "RUNNING", manila("2026-10-04T08:00:00"));
    expect(lastSuccessfulRun(db, "j")?.id).toBe(latest.id);
    expect(lastSuccessfulRun(db, "other")).toBeNull();
  });
});

describe("opsHealth", () => {
  const job = "daily-reconcile";
  it("is never when nothing has ever succeeded", () => {
    expect(state(manila("2026-10-05T12:00:00"))).toBe("never");
  });
  it("is ok when it succeeded today, even before 09:00 or after an early manual run", () => {
    run(job, "SUCCEEDED", manila("2026-10-05T00:30:00"));
    expect(state(manila("2026-10-05T12:00:00"))).toBe("ok");
    expect(state(manila("2026-10-05T23:59:00"))).toBe("ok");
  });
  it("is stale only from 09:00 Manila when nothing succeeded today", () => {
    run(job, "SUCCEEDED", manila("2026-10-04T08:01:00"));
    expect(state(manila("2026-10-05T08:59:00"))).toBe("ok");
    expect(state(manila("2026-10-05T09:00:00"))).toBe("stale");
  });
  it("is failing when the latest finished run failed, and a still-RUNNING run changes nothing", () => {
    run(job, "SUCCEEDED", manila("2026-10-05T08:00:00"));
    run(job, "FAILED", manila("2026-10-05T10:00:00"));
    run(job, "RUNNING", manila("2026-10-05T11:00:00"));
    expect(state(manila("2026-10-05T12:00:00"))).toBe("failing");
  });
  it("clears failing once a later run succeeds", () => {
    run(job, "FAILED", manila("2026-10-05T08:00:00"));
    run(job, "SUCCEEDED", manila("2026-10-05T08:40:00"));
    expect(state(manila("2026-10-05T12:00:00"))).toBe("ok");
  });
  it("links each row to its fix and reports emails", () => {
    const now = manila("2026-10-05T12:00:00");
    const rows = (e: { failed: number; stuck: number }) => opsHealth({ billing: input(job), backup: input(job), email: e }, now)[2];
    expect(rows({ failed: 2, stuck: 0 })).toMatchObject({ state: "failing", detail: "2 failed", href: "/admin/notifications?status=FAILED" });
    expect(rows({ failed: 0, stuck: 3 })).toMatchObject({ state: "overdue", detail: "3 waiting too long", href: "/admin/notifications" });
    expect(rows({ failed: 0, stuck: 0 }).state).toBe("ok");
    expect(opsHealth({ billing: input(job), backup: input(job), email }, now)[1].href).toBe("/admin/settings#backups");
  });
});

describe("emailHealth", () => {
  const NOW = manila("2026-10-05T12:00:00");
  let n = 0;
  function mail(over: Partial<typeof s.emailLogs.$inferInsert>) {
    n += 1;
    return db.insert(s.emailLogs).values({ type: "TEST", toEmail: "a@example.com", subject: "x", dedupeKey: `k${n}`, ...over }).returning().get();
  }
  it("counts FAILED rows newer than the latest SENT one, so it clears when mail flows again", () => {
    mail({ status: "FAILED", createdAt: manila("2026-10-01T08:00:00"), nextAttemptAt: manila("2026-10-01T10:40:00") });
    mail({ status: "SENT", sentAt: manila("2026-10-02T08:00:00"), createdAt: manila("2026-10-02T08:00:00") });
    mail({ status: "FAILED", createdAt: manila("2026-10-03T08:00:00"), nextAttemptAt: manila("2026-10-03T10:40:00") });
    expect(emailHealth(db, NOW).failed).toBe(1);
    mail({ status: "SENT", sentAt: manila("2026-10-04T08:00:00"), createdAt: manila("2026-10-04T08:00:00") });
    expect(emailHealth(db, NOW).failed).toBe(0);
  });
  it("still counts a failure whose retries outlived a later successful send", () => {
    mail({ status: "FAILED", createdAt: manila("2026-10-03T08:00:00"), nextAttemptAt: manila("2026-10-03T10:40:00") });
    mail({ status: "SENT", sentAt: manila("2026-10-03T09:00:00"), createdAt: manila("2026-10-03T09:00:00") });
    expect(emailHealth(db, NOW).failed).toBe(1);
  });
  it("clears when a message goes out minutes after the last failure", () => {
    // Final claim at 10:30 leaves nextAttemptAt at 10:40 (claim + 10 min lease); the next mail is sent at 10:33.
    mail({ status: "FAILED", createdAt: manila("2026-10-03T08:00:00"), nextAttemptAt: manila("2026-10-03T10:40:00") });
    mail({ status: "SENT", sentAt: manila("2026-10-03T10:33:00"), createdAt: manila("2026-10-03T10:32:00") });
    expect(emailHealth(db, NOW).failed).toBe(0);
  });
  it("counts every FAILED row when nothing was ever sent", () => {
    mail({ status: "FAILED" });
    expect(emailHealth(db, NOW).failed).toBe(1);
  });
  it("counts stuck rows only 15 minutes past their next attempt, not ones backing off in the future", () => {
    mail({ status: "PENDING", nextAttemptAt: new Date(NOW.getTime() - 16 * 60_000) });
    mail({ status: "SENDING", nextAttemptAt: new Date(NOW.getTime() - 20 * 60_000) });
    mail({ status: "PENDING", nextAttemptAt: new Date(NOW.getTime() - 5 * 60_000) });
    mail({ status: "PENDING", nextAttemptAt: new Date(NOW.getTime() + 60 * 60_000) });
    expect(emailHealth(db, NOW).stuck).toBe(2);
  });
});
