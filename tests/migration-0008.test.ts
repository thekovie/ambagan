import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createBackup, verifyBackupFile } from "@/server/backup/backup";
import { closeDb, migrateDb, openDb, type Db } from "@/server/db/client";
import { foldersUpTo } from "./helpers/db";

const all = (db: Db, sql: string) => db.$client.prepare(sql).all() as Record<string, unknown>[];
const run = (db: Db, sql: string, ...params: unknown[]) => db.$client.prepare(sql).run(...params);
const NOW = Date.UTC(2026, 9, 1);

function seedOld(db: Db) {
  run(db, "insert into user (id, email, name, role) values ('ana', 'ana@example.com', 'Ana', 'MEMBER')");
  run(db, "insert into subscription (id, name, ref_prefix, fee_minor) values ('spot', 'Spotify', 'SPOT', 7550)");
  for (const [id, period] of [["sent", "2026-07"], ["failed", "2026-08"], ["none", "2026-09"]]) {
    run(
      db,
      `insert into statement (id, reference, user_id, subscription_id, period, subscription_name, amount_minor, outstanding_minor, currency, issued_at, due_at, status)
       values (?, ?, 'ana', 'spot', ?, 'Spotify', 7550, 7550, 'PHP', ?, ?, 'UNPAID')`,
      id,
      id,
      period,
      NOW,
      NOW,
    );
  }
  const email = (id: string, statementId: string, type: string, status: string, sentAt: number | null, to = "ana@example.com") =>
    run(
      db,
      `insert into email_log (id, type, to_email, user_id, statement_id, subject, payload, dedupe_key, status, next_attempt_at, sent_at)
       values (?, ?, ?, 'ana', ?, 's', '{}', ?, ?, ?, ?)`,
      id,
      type,
      to,
      statementId,
      id,
      status,
      NOW,
      sentAt,
    );
  email("older", "sent", "SOA_GENERATED", "SENT", NOW + 1);
  email("newest", "sent", "OVERDUE", "SENT", NOW + 2);
  email("not-asking", "sent", "PAYMENT_DECLINED", "SENT", NOW + 9);
  email("old-address", "sent", "DUE_TODAY", "SENT", NOW + 8, "typo@example.com");
  email("failed", "failed", "OVERDUE", "FAILED", null);
  email("skipped", "failed", "DUE_TODAY", "SKIPPED", null);
}

describe("migration 0008 (when a share was last emailed and messaged)", () => {
  it("keeps every row and fills last emailed from the newest sent asking email", () => {
    const db = openDb(":memory:");
    migrateDb(db, foldersUpTo(8));
    seedOld(db);
    const before = all(db, "select * from statement order by id");

    migrateDb(db);

    const after = all(db, "select * from statement order by id");
    after.forEach((row, i) => expect(row).toMatchObject(before[i]));
    expect(Object.fromEntries(after.map((row) => [row.id, row.last_emailed_at]))).toEqual({ sent: NOW + 2, failed: null, none: null });
    expect(after.every((row) => row.last_messaged_at === null)).toBe(true);
    closeDb(db);
  });

  it("works on a fresh database", () => {
    const db = openDb(":memory:");
    migrateDb(db);
    expect(all(db, "select last_emailed_at, last_messaged_at from statement")).toEqual([]);
    closeDb(db);
  });

  it("restores a backup made before it and brings it up to date", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ambagan-0008-"));
    const db = openDb(path.join(dir, "old.db"));
    migrateDb(db, foldersUpTo(8));
    seedOld(db);
    const info = await createBackup(db, { dir: path.join(dir, "backups"), assetsDir: path.join(dir, "assets"), now: new Date(NOW), keep: 2 });
    closeDb(db);

    const file = path.join(dir, "backups", info.name, "ambagan.db");
    verifyBackupFile(file);
    const restored = openDb(file);
    migrateDb(restored);
    expect(all(restored, "select last_emailed_at from statement where id = 'sent'")).toEqual([{ last_emailed_at: NOW + 2 }]);
    closeDb(restored);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
