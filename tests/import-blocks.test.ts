import { describe, expect, it } from "vitest";
import { readBill } from "@/lib/import/read-bill";
import { mayHideSomeone } from "@/lib/import/text";

function read(...lines: string[]) {
  const result = readBill(lines.join("\n"));
  if (!result.ok) throw new Error(result.reason);
  return result.bill;
}
const rows = (bill: ReturnType<typeof read>) => bill.people.map((p) => [p.name, p.amountMinor]);
const TWO = [["Liza", 10000], ["JD", 20000]];

describe("a bill written as one block per person", () => {
  it.each([
    ["bold names", ["**Liza**", "- Food: ₱90", "- Service: ₱10", "- Total: ₱100", "", "**JD**", "- Food: ₱180", "- Service: ₱20", "- Total: ₱200"]],
    ["headings and bold totals", ["### Liza", "", "- Food: ₱90", "- Service: ₱10", "**Total: ₱100**", "", "### JD", "", "- Food: ₱180", "- Service: ₱20", "**Total: ₱200**"]],
    ["colons, no bullets", ["Liza:", "Food: 90", "VAT: 10", "Total: 100", "JD:", "Food: 180", "VAT: 20", "Total: 200"]],
    ["plain names over bullets", ["Liza", "• Food (Sisig, 2 rice): 90", "• Service: 10", "• Total: 100", "", "JD", "• Drinks: 180", "• Service: 20", "• Total: 200"]],
    ["plain names, no bullets", ["Liza", "Food: 90", "Service: 10", "Total: 100", "", "JD", "Food: 180", "Service: 20", "Total: 200"]],
    ["a gap before the total", ["**Liza**", "- Food: 90", "- Service: 10", "", "**Total: 100**", "", "**JD**", "- Food: 180", "- Service: 20", "", "**Total: 200**"]],
    ["an amount beside the name and a total set apart", ["**Liza: ₱100**", "- Food: 90", "- Service: 10", "", "- Total: 100", "", "**JD: ₱200**", "- Food: 180", "- Service: 20", "**Total: ₱200**"]],
    ["a total with the name in it", ["**Liza**", "- Food: 90", "- Tip: 10", "- Total for Liza: 100", "", "**JD**", "- Food: 180", "- Tip: 20", "- JD's total: 200"]],
    ["the amount beside the name", ["**Liza: ₱100**", "- Food: ₱90", "- Service: ₱10", "", "**JD: ₱200**", "- Food: ₱180", "- Service: ₱20"]],
    ["a numbered list", ["1. **Liza** – ₱100", "   - Food: ₱90", "   - Service: ₱10", "2. **JD** – ₱200", "   - Food: ₱180", "   - Service: ₱20"]],
  ])("reads %s", (_, lines) => {
    const bill = read(...lines);
    expect(rows(bill)).toEqual(TWO);
    expect(bill).toMatchObject({ charges: [], unused: [], totalMinor: null, totalConflict: false });
    expect(mayHideSomeone(bill)).toBe(false);
  });

  const [liza, jd] = [["**Liza**", "- Food: ₱90", "- Service: ₱10", "- Total: ₱100", ""], ["**JD**", "- Food: ₱180", "- Service: ₱20", "- Total: ₱200", ""]];

  it("keeps the title, the bill's own total and people on a single line", () => {
    const bill = read("Dinner — December 17", "", ...liza, ...jd, "Bea: ₱50", "", "**Grand total: ₱350**");
    expect(bill).toMatchObject({ title: "Dinner", date: "December 17", totalMinor: 35000 });
    expect(rows(bill)).toEqual([...TWO, ["Bea", 5000]]);
  });

  it("leaves the amount blank for a block with no total, two totals or an unreadable one", () => {
    const blank = (...lines: string[]) => rows(read(...liza, ...jd, ...lines));
    expect(blank("**Bea**", "- Food: ₱90", "", "Total: ₱300")).toEqual([...TWO, ["Bea", null]]);
    expect(blank("**Bea**", "- Food: ₱90", "- Total: ₱100", "- Total due: ₱110")).toEqual([...TWO, ["Bea", null]]);
    expect(blank("**Bea**", "- Food: ₱90", "- Total: 1.5k")).toEqual([...TWO, ["Bea", null]]);
    expect(blank("**Bea: ₱100**", "- Food: ₱90", "- Total: ₱90")).toEqual([...TWO, ["Bea", null]]);
  });

  it.each(["**Summary**", "Final amounts:", "## Who owes what"])("counts people once when %s repeats them, and keeps a repeat that differs", (heading) => {
    expect(rows(read(...liza, ...jd, heading, "- Liza: ₱100", "- JD: ₱200", "- Total: ₱300"))).toEqual(TWO);
    expect(rows(read(...liza, ...jd, heading, "- Liza: ₱100", "- JD: ₱210"))).toEqual([...TWO, ["JD", 21000]]);
  });

  it("stays quick on long pastes", () => {
    const start = performance.now();
    for (const text of ["a\n\n".repeat(6600), "a:\n1\n".repeat(3300), "**a**\n- b: 1\n".repeat(1400), `a:\n${" - b: 1\n".repeat(2200)}`]) readBill(text);
    expect(performance.now() - start).toBeLessThan(2000);
  });

  it("points out payments inside a block, and reads (paid) on the name", () => {
    const bill = read(...liza, "**JD (paid)**", "- Food: ₱180", "- Service: ₱20", "- Total: ₱200", "- Paid: ₱50", "- Balance: ₱150");
    expect(bill.people[1]).toMatchObject({ name: "JD", amountMinor: 20000, paidMinor: 20000 });
    expect(bill.unused).toEqual(["Paid: ₱50", "Balance: ₱150"]);
  });

  it("never loses someone listed under a heading or right after a block", () => {
    const names = (...lines: string[]) => read(...liza, ...jd, ...lines).people.map((p) => p.name);
    expect(names("**Others**", "- Bea: 50", "- Rico: 60", "- Total: 110", "", "Grand total: 410")).toEqual(["Liza", "JD", "Bea", "Rico"]);
    expect(names("Others:", "- Bea: 50")).toEqual(["Liza", "JD", "Bea"]);
    expect(names("**Totals**", "- Liza: 100", "- JD: 200", "- Bea: 50")).toEqual(["Liza", "JD", "Bea"]);
    expect(names("**Nico**", "- Food: ₱90", "- Service: ₱10", "Bea: ₱50")).toContain("Bea");
  });

  it("points out a line without an amount inside a block", () => {
    const bill = read(...liza, "**JD**", "- Food: ₱180", "- Service: ₱20", "- Bea - to follow", "- Total: ₱200");
    expect(bill.unused).toEqual(["Bea - to follow"]);
    expect(mayHideSomeone(bill)).toBe(true);
  });

  it("reads the total of someone whose short name is inside the word", () => {
    expect(rows(read("**Al**", "- Food: 90", "- Service: 10", "- Total: 100", "", ...jd))).toEqual([["Al", 10000], ["JD", 20000]]);
  });

  it.each([
    ["after the total", ["Service: 20", "Total: 200", "Paid: 50", "Balance: 150"]],
    ["before the total", ["Paid: 50", "Balance: 150", "Service: 20", "Total: 200"]],
  ])("points out payments %s when nothing is indented", (_, lines) => {
    const bill = read("Liza", "Food: 100", "Total: 100", "", "JD", "Food: 180", ...lines);
    expect(rows(bill)).toEqual(TWO);
    expect(bill.unused).toEqual(["Paid: 50", "Balance: 150"]);
  });

  it.each(["**Grand total: ₱400**", "Total: ₱400", "- Grand total: ₱400"])("doesn't bill the last person the whole bill: %s", (line) => {
    const bill = read(...liza, ...jd, "**Nico**", "- Food: ₱90", "- Service: ₱10", line);
    expect(rows(bill)).toEqual([...TWO, ["Nico", null]]);
    expect(bill.totalMinor).toBe(40000);
  });

  it("keeps two people with the same name and amount", () => {
    expect(rows(read(...liza, ...jd, ...liza))).toEqual([...TWO, ["Liza", 10000]]);
  });

  it.each([
    ["two restaurants", ["**Jollibee**", "- Ana: 100", "- Ben: 100", "- Service: 20", "- Total: 220", "", "**Starbucks**", "- Ana: 150", "- Ben: 150", "- Service: 30", "- Total: 330"]],
    ["one list under a title", ["**Agave**", "- Ana: 100", "- Liza: 200", "- Service: 30", "- Total: 330"]],
    ["one list and its receipt", ["**Agave**", "- Ana: 100", "- Liza: 230", "- Total: 330", "", "**Receipt**", "- Food: 300", "- Service: 30", "- Total: 330"]],
    ["two meals", ["**Lunch**", "- Ana: 100", "- Service: 10", "- Total: 110", "", "**Dinner**", "- Ana: 200", "- Service: 20", "- Total: 220"]],
    ["a block per dish", ["**Sisig**", "- Ana: 100", "- Liza: 100", "- Total: 200", "", "**Rice**", "- Ana: 20", "- Liza: 20", "- Total: 40"]],
  ])("never takes a heading for a person in %s", (_, lines) => {
    expect(read(...lines).people.map((p) => p.name)).toContain("Ana");
  });
});
