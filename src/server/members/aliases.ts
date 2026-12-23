import { eq, sql } from "drizzle-orm";
import { isErasedEmail } from "@/lib/guest";
import { cleanDisplayName, nameKey } from "@/lib/names";
import { recordAudit } from "@/server/audit";
import { isActiveAdmin } from "@/server/bills/create";
import type { Db } from "@/server/db/client";
import { userAlias, users } from "@/server/db/schema";

export const MAX_ALIASES = 10;
export const MAX_ALIAS_LENGTH = 80;

const asDb = (tx: unknown) => tx as Db;

/** Everyone's nicknames by person, oldest first, in one query. */
export function aliasesByUser(db: Db): Map<string, string[]> {
  const byUser = new Map<string, string[]>();
  for (const { userId, alias } of db.select().from(userAlias).orderBy(sql`rowid`).all()) {
    byUser.set(userId, [...(byUser.get(userId) ?? []), alias]);
  }
  return byUser;
}

type Refusal =
  | { ok: false; error: "NOT_FOUND" | "ERASED" | "INVALID" | "LIMIT" }
  /** `owner` is the name of whoever already goes by it. */
  | { ok: false; error: "TAKEN"; owner: string };

/** Who else goes by this key: anyone's nickname (deactivated people too), or an active person's name. */
function otherOwner(db: Db, key: string, userId: string): string | null {
  const owner =
    db
      .select({ name: users.name, email: users.email })
      .from(userAlias)
      .innerJoin(users, eq(users.id, userAlias.userId))
      .where(eq(userAlias.aliasKey, key))
      .all()[0] ??
    db
      .select()
      .from(users)
      .where(eq(users.isActive, true))
      .all()
      .find((u) => u.id !== userId && nameKey(u.name ?? "") === key);
  return owner ? owner.name?.trim() || owner.email : null;
}

function editablePerson(db: Db, userId: string) {
  const person = db.select().from(users).where(eq(users.id, userId)).get();
  if (!person) return { ok: false, error: "NOT_FOUND" } as const;
  if (isErasedEmail(person.email)) return { ok: false, error: "ERASED" } as const;
  return { ok: true, person } as const;
}

const own = (db: Db, userId: string) => db.select().from(userAlias).where(eq(userAlias.userId, userId)).orderBy(sql`rowid`).all();

const audit = (db: Db, actorId: string, action: string, userId: string, count: number) =>
  // Only a count: a nickname is personal data, and erasing a person must leave none behind.
  recordAudit(db, { actorId, action, entityType: "user", entityId: userId, metadata: { count } });

export type SetAliasesResult = { ok: true } | { ok: false; error: "FORBIDDEN" } | (Refusal & { alias?: string });

/** Replaces a person's nicknames (the Members page). All or nothing. */
export function setAliases(db: Db, input: { userId: string; aliases: string[]; actorId: string }): SetAliasesResult {
  if (!isActiveAdmin(db, input.actorId)) return { ok: false, error: "FORBIDDEN" };

  return db.transaction((tx): SetAliasesResult => {
    const t = asDb(tx);
    const target = editablePerson(t, input.userId);
    if (!target.ok) return target;
    const current = own(t, input.userId);
    const has = new Set(current.map((a) => a.aliasKey));
    const ownName = nameKey(target.person.name ?? "");

    const wanted = new Map<string, string>();
    for (const raw of input.aliases) {
      const alias = cleanDisplayName(raw);
      if (!alias) continue;
      const key = nameKey(alias);
      if (!key || alias.length > MAX_ALIAS_LENGTH) return { ok: false, error: "INVALID", alias };
      if (key === ownName || wanted.has(key)) continue;
      // One they already have stays, even if somebody has since taken it as a name.
      const owner = has.has(key) ? null : otherOwner(t, key, input.userId);
      if (owner) return { ok: false, error: "TAKEN", alias, owner };
      wanted.set(key, alias);
    }
    if (wanted.size > MAX_ALIASES) return { ok: false, error: "LIMIT" };
    if (JSON.stringify([...wanted.values()]) === JSON.stringify(current.map((a) => a.alias))) return { ok: true };

    t.delete(userAlias).where(eq(userAlias.userId, input.userId)).run();
    for (const [aliasKey, alias] of wanted) t.insert(userAlias).values({ userId: input.userId, alias, aliasKey }).run();
    audit(t, input.actorId, "member.nicknames_saved", input.userId, wanted.size);
    return { ok: true };
  }, { behavior: "immediate" });
}

export type RememberResult = { userId: string; alias: string } & ({ ok: true } | Refusal | { ok: false; error: "RESERVED" });

function rememberOne(db: Db, userId: string, alias: string, actorId: string): { ok: true } | Refusal | { ok: false; error: "RESERVED" } {
  const target = editablePerson(db, userId);
  if (!target.ok) return target;
  const key = nameKey(alias);
  if (!key || alias.length > MAX_ALIAS_LENGTH) return { ok: false, error: "INVALID" };
  // Salo's word for whoever paid: a different person on every bill.
  if (key === "host") return { ok: false, error: "RESERVED" };
  const current = own(db, userId);
  if (key === nameKey(target.person.name ?? "") || current.some((a) => a.aliasKey === key)) return { ok: true };
  const owner = otherOwner(db, key, userId);
  if (owner) return { ok: false, error: "TAKEN", owner };
  if (current.length >= MAX_ALIASES) return { ok: false, error: "LIMIT" };
  db.insert(userAlias).values({ userId, alias, aliasKey: key }).run();
  audit(db, actorId, "member.nickname_remembered", userId, current.length + 1);
  return { ok: true };
}

/** Adds nicknames confirmed while pasting a bill. Each one is saved or refused by itself. */
export function rememberAliases(
  db: Db,
  input: { pairs: { userId: string; alias: string }[]; actorId: string },
): { ok: true; results: RememberResult[] } | { ok: false; error: "FORBIDDEN" } {
  if (!isActiveAdmin(db, input.actorId)) return { ok: false, error: "FORBIDDEN" };
  return db.transaction((tx) => {
    const t = asDb(tx);
    const results = input.pairs.map(({ userId, alias: raw }): RememberResult => {
      const alias = cleanDisplayName(raw);
      return { userId, alias, ...rememberOne(t, userId, alias, input.actorId) };
    });
    return { ok: true as const, results };
  }, { behavior: "immediate" });
}
