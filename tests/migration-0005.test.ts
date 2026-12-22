import { describe, expect, it } from "vitest";
import { foldersUpTo } from "./helpers/db";
import { migrateDb, openDb } from "@/server/db/client";

describe("migration 0005 (login_code)", () => {
  it("adds the table and index and leaves existing statements and payments intact", () => {
    const db = openDb(":memory:");
    migrateDb(db, foldersUpTo(5));
    const run = (sql: string, ...p: unknown[]) => db.$client.prepare(sql).run(...p);
    const all = (sql: string) => db.$client.prepare(sql).all() as Record<string, unknown>[];
    const NOW = Date.UTC(2026, 9, 1);
    run("insert into user (id, email, name, role) values ('ana', 'ana@example.com', 'Ana', 'MEMBER')");
    run("insert into subscription (id, name, ref_prefix, fee_minor) values ('spot', 'Spotify', 'SPOT', 7550)");
    run("insert into payment_method (id, kind, label) values ('gcash', 'GCASH', 'GCash')");
    run(
      `insert into statement (id, reference, user_id, subscription_id, period, subscription_name, amount_minor, outstanding_minor, currency, issued_at, due_at)
       values ('st', 'SPOT-1', 'ana', 'spot', '2026-10', 'Spotify', 7550, 7550, 'PHP', ?, ?)`,
      NOW,
      NOW,
    );
    run(
      `insert into payment (id, statement_id, user_id, destination_method_id, sending_app, amount_minor, transaction_ref, transaction_ref_norm, transaction_date, status)
       values ('p', 'st', 'ana', 'gcash', 'Maya', 7550, 'REF 1', 'ref1', ?, 'PENDING')`,
      NOW,
    );
    const before = ["user", "statement", "payment"].map((t) => all(`select * from "${t}"`));
    expect(all("select name from sqlite_master where name = 'login_code'")).toEqual([]);

    migrateDb(db, foldersUpTo(6)); // later migrations change payment columns: see migration-0007.test.ts

    expect(["user", "statement", "payment"].map((t) => all(`select * from "${t}"`))).toEqual(before);
    expect(all("select name from sqlite_master where name in ('login_code', 'login_code_email_created_idx') order by name")).toEqual([
      { name: "login_code" },
      { name: "login_code_email_created_idx" },
    ]);
    expect(all("pragma integrity_check")).toEqual([{ integrity_check: "ok" }]);
  });
});
