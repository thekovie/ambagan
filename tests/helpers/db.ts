import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { migrateDb, openDb, type Db } from "@/server/db/client";
import { paymentMethods } from "@/server/db/schema";

/** Fresh in-memory database with all migrations applied. */
export function createTestDb(): Db {
  const db = openDb(":memory:");
  migrateDb(db);
  return db;
}

/** A database where members can already pay somewhere: creating an ambag needs at least one active method. */
export function createTestDbWithMethod(): Db {
  const db = createTestDb();
  db.insert(paymentMethods).values({ kind: "GCASH", label: "GCash", accountName: "Admin", accountNumber: "0917", isActive: true }).run();
  return db;
}

const REAL = path.join(process.cwd(), "drizzle");
const JOURNAL = "meta/_journal.json";

/** A copy of the migrations folder that stops after the first `count` migrations: the app as it was before. */
export function foldersUpTo(count: number): string {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "ambagan-migrations-"));
  fs.mkdirSync(path.join(folder, "meta"));
  const journal = JSON.parse(fs.readFileSync(path.join(REAL, JOURNAL), "utf8")) as { entries: { tag: string }[] };
  journal.entries = journal.entries.slice(0, count);
  fs.writeFileSync(path.join(folder, JOURNAL), JSON.stringify(journal));
  for (const { tag } of journal.entries) fs.copyFileSync(path.join(REAL, `${tag}.sql`), path.join(folder, `${tag}.sql`));
  return folder;
}
