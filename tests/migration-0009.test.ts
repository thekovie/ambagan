import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createBackup, verifyBackupFile } from "@/server/backup/backup";
import { closeDb, migrateDb, openDb, type Db } from "@/server/db/client";
import { foldersUpTo } from "./helpers/db";

const all = (db: Db, sql: string) => db.$client.prepare(sql).all() as Record<string, unknown>[];
const run = (db: Db, sql: string, ...params: unknown[]) => db.$client.prepare(sql).run(...params);
const NOW = Date.UTC(2026, 11, 1);
const TABLES = ["user", "subscription", "statement"];
const dump = (db: Db) => TABLES.map((table) => all(db, `select * from ${table} order by id`));

function seedOld(db: Db) {
  run(db, "insert into user (id, email, name, role) values ('ana', 'ana@example.com', 'Ana', 'MEMBER')");
  run(db, "insert into subscription (id, name, ref_prefix, fee_minor) values ('spot', 'Spotify', 'SPOT', 7550)");
  run(
    db,
    `insert into statement (id, reference, user_id, subscription_id, period, subscription_name, amount_minor, outstanding_minor, currency, issued_at, due_at, status)
     values ('s1', 's1', 'ana', 'spot', '2026-12', 'Spotify', 7550, 7550, 'PHP', ?, ?, 'UNPAID')`,
    NOW,
    NOW,
  );
}

describe("migration 0009 (nicknames)", () => {
  it("keeps every row and adds an empty nickname table", () => {
    const db = openDb(":memory:");
    migrateDb(db, foldersUpTo(9));
    seedOld(db);
    const before = dump(db);

    migrateDb(db);

    expect(dump(db)).toEqual(before);
    expect(all(db, "select * from user_alias")).toEqual([]);
    closeDb(db);
  });

  it("works on a fresh database: one owner per key, and nicknames go with their person", () => {
    const db = openDb(":memory:");
    migrateDb(db);
    seedOld(db);
    run(db, "insert into user (id, email) values ('ben', 'ben@example.com')");
    run(db, "insert into user_alias (id, user_id, alias, alias_key) values ('a1', 'ben', 'Benj', 'benj')");
    expect(() => run(db, "insert into user_alias (id, user_id, alias, alias_key) values ('a2', 'ana', 'Benj', 'benj')")).toThrow(/UNIQUE/);
    run(db, "delete from user where id = 'ben'");
    expect(all(db, "select * from user_alias")).toEqual([]);
    closeDb(db);
  });

  it("restores a backup made before it and brings it up to date", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ambagan-0009-"));
    const db = openDb(path.join(dir, "old.db"));
    migrateDb(db, foldersUpTo(9));
    seedOld(db);
    const before = dump(db);
    const info = await createBackup(db, { dir: path.join(dir, "backups"), assetsDir: path.join(dir, "assets"), now: new Date(NOW), keep: 2 });
    closeDb(db);

    const file = path.join(dir, "backups", info.name, "ambagan.db");
    verifyBackupFile(file);
    const restored = openDb(file);
    migrateDb(restored);
    expect(dump(restored)).toEqual(before);
    expect(all(restored, "select * from user_alias")).toEqual([]);
    closeDb(restored);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
