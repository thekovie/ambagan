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

/** Statements and payments as the schema before 0007 held them. */
function seedOld(db: Db) {
  run(db, "insert into user (id, email, name, role) values ('admin', 'admin@example.com', 'Admin', 'ADMIN'), ('ana', 'ana@example.com', 'Ana', 'MEMBER')");
  run(db, "insert into subscription (id, name, ref_prefix, fee_minor) values ('spot', 'Spotify', 'SPOT', 7550)");
  run(db, "insert into payment_method (id, kind, label) values ('gcash', 'GCASH', 'GCash')");
  const statement = (id: string, period: string, status: string, outstanding: number) =>
    run(
      db,
      `insert into statement (id, reference, user_id, subscription_id, period, subscription_name, amount_minor, outstanding_minor, currency, issued_at, due_at, status)
       values (?, ?, 'ana', 'spot', ?, 'Spotify', 7550, ?, 'PHP', ?, ?, ?)`,
      id,
      id,
      period,
      outstanding,
      NOW,
      NOW,
      status,
    );
  statement("exact", "2026-06", "PAID", 0);
  statement("short", "2026-07", "PAID", 0);
  statement("over", "2026-08", "PAID", 0);
  statement("declined", "2026-09", "UNPAID", 7550);
  statement("waiting", "2026-10", "UNDER_VERIFICATION", 7550);
  const payment = (id: string, statementId: string, status: string, amount: number) =>
    run(
      db,
      `insert into payment (id, statement_id, user_id, destination_method_id, sending_app, amount_minor, transaction_ref, transaction_ref_norm, transaction_date, status, notes, reviewed_by, reviewed_at, adjustment_note)
       values (?, ?, 'ana', 'gcash', 'Maya', ?, ?, ?, ?, ?, 'note', 'admin', ?, 'why')`,
      id,
      statementId,
      amount,
      id,
      id,
      NOW,
      status,
      NOW,
    );
  payment("p-exact", "exact", "APPROVED", 7550);
  payment("p-short", "short", "APPROVED", 5000);
  payment("p-over", "over", "APPROVED", 9000);
  payment("p-declined", "declined", "DECLINED", 1000);
  payment("p-waiting", "waiting", "PENDING", 5000);
}

describe("migration 0007 (mark as paid and partial payments)", () => {
  it("rebuilds payment keeping every row, records old waivers, and keeps the indexes", () => {
    const db = openDb(":memory:");
    migrateDb(db, foldersUpTo(7));
    seedOld(db);
    const tables = ["user", "statement", "payment"];
    const before = tables.map((t) => all(db, `select * from "${t}" order by id`));

    migrateDb(db);

    tables.forEach((table, t) => {
      const after = all(db, `select * from "${table}" order by id`);
      expect(after).toHaveLength(before[t].length);
      after.forEach((row, i) => expect(row).toMatchObject(before[t][i]));
    });
    expect(all(db, "select id, waived_minor from payment where waived_minor != 0")).toEqual([{ id: "p-short", waived_minor: 2550 }]);
    const fresh = all(db, "select source, reported_minor, payer_name, reversed_at, reversed_by, reversal_reason from payment");
    expect(fresh).toEqual(fresh.map(() => ({ source: "MEMBER", reported_minor: null, payer_name: null, reversed_at: null, reversed_by: null, reversal_reason: null })));

    const nullable = all(db, "select name from pragma_table_info('payment') where \"notnull\" = 0").map((c) => c.name);
    expect(nullable).toEqual(expect.arrayContaining(["destination_method_id", "sending_app", "transaction_ref", "transaction_ref_norm", "transaction_date"]));
    const indexes = all(db, "select name, sql from sqlite_master where type = 'index' and tbl_name = 'payment' and sql is not null order by name");
    expect(indexes.map((i) => i.name)).toEqual([
      "payment_one_pending_per_statement",
      "payment_ref_idx",
      "payment_reference_in_use",
      "payment_statement_idx",
      "payment_status_idx",
    ]);
    expect(indexes[0].sql).toContain(`WHERE "payment"."status" = 'PENDING'`);
    expect(indexes[2].sql).toContain(`WHERE "payment"."status" NOT IN ('DECLINED','REVERSED')`);
    expect(all(db, "pragma foreign_key_check")).toEqual([]);
    expect(all(db, "pragma foreign_keys")).toEqual([{ foreign_keys: 1 }]);
    expect(all(db, "pragma integrity_check")).toEqual([{ integrity_check: "ok" }]);
    expect(() => run(db, "delete from statement where id = 'exact'")).toThrow(/FOREIGN KEY/);
  });

  it("backs up and reopens a database holding a row with no method or reference", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ambagan-0007-"));
    const db = openDb(path.join(root, "live.db"));
    try {
      migrateDb(db);
      seedOld(db);
      run(db, "insert into payment (id, statement_id, user_id, amount_minor, status, source) values ('cash', 'declined', 'ana', 100, 'APPROVED', 'ADMIN')");
      const info = await createBackup(db, { dir: path.join(root, "backups"), assetsDir: path.join(root, "assets"), now: new Date(), keep: 2 });
      const file = path.join(root, "backups", info.name, "ambagan.db");
      verifyBackupFile(file);
      const restored = openDb(file);
      migrateDb(restored);
      expect(all(restored, "select destination_method_id, transaction_ref from payment where id = 'cash'")).toEqual([{ destination_method_id: null, transaction_ref: null }]);
      closeDb(restored);
    } finally {
      closeDb(db);
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
