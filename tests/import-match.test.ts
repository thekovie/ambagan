import { describe, expect, it } from "vitest";
import { canRemember, guestName, matchNames, type Matchable } from "@/lib/import/match";
import { person } from "@/lib/import/text";

const people: Matchable[] = [
  { id: "me", name: "Ana Reyes" },
  { id: "liza", name: "Liza Ramos", aliases: ["Lisbeth"] },
  { id: "jd", name: "JD Cruz" },
  { id: "jose", name: "José Dizon" },
  { id: "mark1", name: "Mark Tan" },
  { id: "mark2", name: "Mark Uy" },
  { id: "gone", name: "Nico", inactive: true },
];
const match = (name: string, list = people) => matchNames([person(name, 0)], list, "me")[0];

describe("matching pasted names", () => {
  it("matches a full name or nickname, ignoring case, accents and spaces", () => {
    expect(match("  ana   REYES ")).toEqual({ kind: "matched", id: "me", isYou: true });
    expect(match("jose dizon")).toEqual({ kind: "matched", id: "jose", isYou: false });
    expect(match("lisbeth")).toMatchObject({ kind: "matched", id: "liza" });
    expect(match("Ana Reyes (left)")).toMatchObject({ kind: "matched", id: "me" });
  });

  it("only suggests a first name, part of a name or a near spelling", () => {
    expect(match("Ana")).toMatchObject({ kind: "suggested", id: "me" });
    expect(match("Ramos")).toMatchObject({ kind: "suggested", id: "liza" });
    expect(match("Lisa")).toMatchObject({ kind: "suggested", id: "liza" });
    expect(match("Liza Ramso")).toMatchObject({ kind: "suggested", id: "liza" });
  });

  it("picks nobody when two fit, nothing is close, or the person is deactivated", () => {
    for (const name of ["Mark", "Zed", "Liz Romas x", "Nico"]) expect(match(name), name).toEqual({ kind: "none" });
  });

  it("only suggests a full name that is also someone else's first name, or a numbered Salo name", () => {
    const list = [{ id: "a", name: "Ben" }, { id: "b", name: "Ben Santos" }];
    expect(match("Ben", list)).toMatchObject({ kind: "suggested", id: "a" });
    expect(match("Ana Reyes (2)")).toMatchObject({ kind: "suggested", id: "me" });
  });

  it("stops matching by itself when a rename collides with a nickname", () => {
    expect(match("Lisbeth", [...people, { id: "new", name: "Lisbeth" }])).toEqual({ kind: "none" });
  });

  it("never remembers Host, numbered, left or repeated names", () => {
    const pasted = ["Host", "Ana (2)", "Ben (left)", "Carl", "carl", "Dina"].map((n) => person(n, 0));
    expect(pasted.map((_, i) => canRemember(pasted, i))).toEqual([false, false, false, false, false, true]);
  });
});

describe("a new guest's name", () => {
  const named = (...names: string[]) => names.map((n, i) => guestName(names.map((name) => person(name, 0)), i));

  it("drops (left), keeps (2), and keeps (left) when it tells two people apart", () => {
    expect(named("Ben (left)", "Ana (2)", "Gio (2) (left)", "Carl")).toEqual(["Ben", "Ana (2)", "Gio (2)", "Carl"]);
    expect(named("Ben (left)", "ben")).toEqual(["Ben (left)", "ben"]);
  });
});
