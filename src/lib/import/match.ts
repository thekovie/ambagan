import { nameKey } from "@/lib/names";
import type { ImportPerson } from "./types";

/** The part of `Participant` (server/bills/queries.ts) matching needs. */
export interface Matchable {
  id: string;
  name: string;
  aliases?: string[];
  inactive?: boolean;
}

/** `matched` is safe to preselect; `suggested` must be confirmed by the admin. */
export type Match = { kind: "matched" | "suggested"; id: string; isYou: boolean } | { kind: "none" };

interface Known {
  id: string;
  full: string;
  first: string;
  aliases: string[];
}

/** Salo's "(2)": a second person with that name, so the name alone can't say which. */
const NUMBERED = /\(\d{1,2}\)/;

function withinDistance(a: string, b: string, max: number): boolean {
  if (Math.abs(a.length - b.length) > max) return false;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row.push(Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
    previous = row;
  }
  return previous[b.length] <= max;
}

/** A first name or part of a name; failing that, one or two letters off. */
function near(key: string, known: Known[]): Known[] {
  if (key.length < 2) return [];
  const part = known.filter((k) => [k.full, ...k.aliases].some((name) => ` ${name}`.includes(` ${key}`)));
  if (part.length > 0 || key.length < 3) return part;
  const off = key.length <= 5 ? 1 : 2;
  return known.filter((k) => [k.full, k.first, ...k.aliases].some((name) => withinDistance(key, name, off)));
}

function matchOne(person: Pick<ImportPerson, "name" | "matchName">, known: Known[], currentUserId: string): Match {
  const key = nameKey(person.matchName);
  const found = (kind: "matched" | "suggested", id: string): Match => ({ kind, id, isYou: id === currentUserId });
  const exact = known.filter((k) => k.full === key || k.aliases.includes(key));
  if (exact.length > 1) return { kind: "none" };
  if (exact.length === 1) {
    const [only] = exact;
    const alsoFirstName = only.full === key && known.some((k) => k.id !== only.id && k.first === key);
    return found(alsoFirstName || NUMBERED.test(person.name) ? "suggested" : "matched", only.id);
  }
  const close = near(key, known);
  return close.length === 1 ? found("suggested", close[0].id) : { kind: "none" };
}

/** One result per pasted person, in order. Deactivated people never match. */
export function matchNames(people: Pick<ImportPerson, "name" | "matchName">[], participants: Matchable[], currentUserId: string): Match[] {
  const known = participants
    .filter((p) => !p.inactive)
    .map((p) => {
      const full = nameKey(p.name);
      return { id: p.id, full, first: full.split(" ")[0], aliases: (p.aliases ?? []).map(nameKey) };
    });
  return people.map((person) => matchOne(person, known, currentUserId));
}

/** Whether this pasted name may be saved as a nickname: not "Host", not numbered or left, not used twice. */
export function canRemember(people: Pick<ImportPerson, "name">[], index: number): boolean {
  const { name } = people[index];
  const key = nameKey(name);
  return key !== "host" && !NUMBERED.test(name) && !/\(left\)/i.test(name) && people.filter((p) => nameKey(p.name) === key).length === 1;
}

/** What a new guest is called: without Salo's "(left)", unless that is all that tells two people apart. */
export function guestName(people: Pick<ImportPerson, "name">[], index: number): string {
  const { name } = people[index];
  const plain = name.replace(/ \(left\)/i, "");
  return people.some((p, i) => i !== index && nameKey(p.name) === nameKey(plain)) ? name : plain;
}
