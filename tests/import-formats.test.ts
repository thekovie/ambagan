import { describe, expect, it } from "vitest";
import { readBill } from "@/lib/import/read-bill";
import { checkImport } from "@/lib/import/review";
import { mayHideSomeone } from "@/lib/import/text";
import type { ImportBill } from "@/lib/import/types";

function read(...lines: string[]): ImportBill {
  const result = readBill(lines.join("\n"));
  if (!result.ok) throw new Error(result.reason);
  return result.bill;
}
const rows = (bill: ImportBill) => bill.people.map((p) => [p.name, p.amountMinor]);
const two = [["Ana", 58682], ["Liza", 58679]];

describe("plain lists and chat", () => {
  it("reads a ChatGPT list with its title, date and total", () => {
    const bill = read("Dinner — December 17", "", "Ana: ₱586.82", "Liza: ₱586.79", "", "Total: ₱1,173.61");
    expect(bill).toMatchObject({ source: "text", title: "Dinner", date: "December 17", totalMinor: 117361 });
    expect(rows(bill)).toEqual(two);
  });

  it("drops bullets, numbering, bold, times and sender names, and ignores paragraphs", () => {
    const bill = read(
      "Here's the breakdown for Saturday:",
      "We had a great time and I paid for everything, so here is what each of you owes me ₱1,173.61 in all.",
      "1. **Ana**: ₱586.82",
      "- Liza - ₱586.79",
      "[12/17/26, 7:42 PM] Ana Reyes: JD ₱10",
      "7:43 PM Ana: Ben: PHP 1,000",
      "• Carlo 586.82",
      "Please send it to GCash 0917 123 4567 by Dec 20.",
    );
    expect(rows(bill)).toEqual([...two, ["JD", 1000], ["Ben", 100000], ["Carlo", 58682]]);
    expect(bill.title).toBe("Here's the breakdown for Saturday");
    expect(bill.unused).toHaveLength(1);
  });

  it("counts the last amount of a sum, and none when two have no =", () => {
    const bill = read("Ana: 538.72 + 48.10 = 586.82", "Liza: 500 + 86.79", "JD - 500", "Ben -500", "Carlo-70");
    expect(rows(bill)).toEqual([["Ana", 58682], ["Liza", null], ["JD", 50000], ["Ben", null], ["Carlo", 7000]]);
  });

  it("flags what it can't take exactly: three decimals, 50,50 and other currencies", () => {
    expect(rows(read("Ana: 1.234", "Liza: 50,50", "JD: $20", "Ben: USD 5", "Carlo: ₱-3"))).toEqual([["Ana", null], ["Liza", null], ["JD", null], ["Ben", null], ["Carlo", null]]);
  });

  it("keeps service, tax, tip, delivery, discount and subtotal lines out of the people", () => {
    const bill = read("Ana: 100", "Subtotal: 100", "Service charge (10%): 10", "VAT: 12", "Tip: 5", "Delivery fee: 49", "Senior discount: -20", "Grand total: 156");
    expect(rows(bill)).toEqual([["Ana", 10000]]);
    expect(bill.totalMinor).toBe(15600);
    expect(bill.charges.map((c) => [c.kind, c.amountMinor])).toEqual([["subtotal", 10000], ["charge", 1000], ["charge", 1200], ["charge", 500], ["charge", 4900], ["discount", 2000]]);
  });

  it("never reads a total label as a person", () => {
    const bill = read("Ana: 100", "Total per person: 100", "Total (8 pax): ₱800", "Amount due: 800");
    expect([rows(bill), bill.totalMinor]).toEqual([[["Ana", 10000]], 80000]);
    expect(rows(read("| Who | Owes |", "|---|---|", "| Ana | 586.82 |", "| Liza | 586.79 |"))).toEqual(two);
  });

  it("leaves the total blank when two totals differ", () => {
    expect(read("Ana: 100", "Total: 100", "Grand total: 120")).toMatchObject({ totalMinor: null, totalConflict: true });
  });

  it("keeps scripts and formulas as plain text", () => {
    const bill = read("Ana <script>: 100", '=HYPERLINK("x"): 200');
    expect(rows(bill)).toEqual([["Ana <script>", 10000], ['=HYPERLINK("x")', 20000]]);
  });

  it("says when there is nothing to read", () => {
    expect(readBill("see you tomorrow")).toMatchObject({ ok: false, reason: "nothing-found" });
    expect(readBill("")).toMatchObject({ ok: false, message: "We couldn't find any names with amounts. Put one person per line, like Ana: 250." });
  });
});

describe("tables", () => {
  it("takes the Total column of a Markdown table, not the food", () => {
    const bill = read("Agave - Dec 17", "", "| Name | Food | Service | Total |", "|------|------|---------|-------|", "| **Ana** | 538.72 | 48.10 | 586.82 |", "| Liza | 538.70 | 48.09 | 586.79 |", "| Total | | | 1,173.61 |");
    expect(bill).toMatchObject({ source: "table", title: "Agave", date: "Dec 17", totalMinor: 117361, workedOut: false });
    expect(rows(bill)).toEqual(two);
  });

  it("works amounts out from food, service and discount when there is no final column", () => {
    const bill = read("Name,Food,Subtotal,Service charge,Discount", "Ana,100,999,10,-5", "Liza,,100,10,0", "JD,100,0,,");
    expect(rows(bill)).toEqual([["Ana", 10500], ["Liza", null], ["JD", 10000]]);
    expect(bill.workedOut).toBe(true);
    expect(rows(read("Name,Amount,Service charge", "Ana,100,10"))).toEqual([["Ana", 11000]]);
  });

  it("reads Amount due beside Total as the balance, and lists a paid cell it can't read", () => {
    const bill = read("Member\tTotal\tPaid\tAmount due", "Ana\t500\t100\t400", "Liza\t500\tyes\t");
    expect(bill.people.map((p) => [p.amountMinor, p.paidMinor, p.balanceMinor])).toEqual([[50000, 10000, 40000], [50000, 0, null]]);
    expect(bill.unused).toEqual(['Liza: paid "yes"']);
    expect(read("Name,Total,Amount paid", "Ana,500,600").people[0]).toMatchObject({ balanceMinor: 0, overpaid: true });
  });

  it("reads quoted CSV, tab-separated text and two columns with no header", () => {
    expect(rows(read("name,final amount", '"Reyes, Ana","1,586.82"'))).toEqual([["Reyes, Ana", 158682]]);
    expect(rows(read("Participant\tAmount", "Ana\t586.82", "Liza\t586.79"))).toEqual(two);
    const bare = read("Agave · Dec 17", "Ana,586.82", "Liza,586.79", "Total,1173.61");
    expect([bare.source, bare.title, bare.totalMinor]).toEqual(["csv", "Agave", 117361]);
    expect(rows(bare)).toEqual(two);
  });

  it("gives a row with an unquoted comma no amount", () => {
    expect(rows(read("Name,Total", "Ana,1,760.43", "Liza,586.79"))).toEqual([["Ana", null], ["Liza", 58679]]);
  });

  it("reads the three JSON shapes", () => {
    const list = read('[{"name":"Ana","amount":586.82},{"name":"Liza","amount":"586.79"}]');
    const inside = read('```json\n{"title":"Agave","date":"Thu, Dec 17","participants":[{"name":"Ana","finalAmount":586.82},{"name":"Liza","final_amount":586.79}],"total":1173.61}\n```');
    const pairs = read('{"Ana":586.82,"Liza":586.79,"Total":1173.61}');
    for (const bill of [list, inside, pairs]) expect([bill.source, rows(bill)]).toEqual(["json", two]);
    expect(inside).toMatchObject({ title: "Agave", date: "Dec 17", totalMinor: 117361 });
    expect(pairs.totalMinor).toBe(117361);
  });

  it("does not follow __proto__ keys, and never rounds a long decimal", () => {
    const bill = read('[{"__proto__":{"amount":1},"name":"Ana","constructor":"x"},{"name":"Liza","amount":0.125}]');
    expect(rows(bill)).toEqual([["Ana", null], ["Liza", null]]);
    expect(({} as Record<string, unknown>).amount).toBeUndefined();
    expect(rows(read('{"__proto__": 5, "Ana": 1}'))).toEqual([["Ana", 100]]);
  });
});

describe("limits", () => {
  const people = (n: number) => Array.from({ length: n }, (_, i) => `P${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26))}: 1`).join("\n");

  it("fills in nothing past 20,000 characters, 50 people or 60 dishes", () => {
    expect(readBill(people(50))).toMatchObject({ ok: true });
    for (const text of [people(51), "Ana: 1\n".repeat(3000), `T\nWho ordered what (round 1)\n\nAna: 61 items\n${"  x ×1\n".repeat(61)}`]) {
      expect(readBill(text)).toMatchObject({ ok: false, reason: "too-long", message: "That's too long to read. Keep it to 20,000 characters, 50 people and 60 dishes." });
    }
  });

  it("stays fast on the worst 20,000 characters", () => {
    const fill = (unit: string) => unit.repeat(Math.ceil(20_000 / unit.length)).slice(0, 20_000);
    const units = [" ", "-", "- ", "1", "1,", "1.", "₱", "=", ":", "a ", "a:", "[", "{", "|", '"', ",", "\t", "(", " (2)", " · ", " paid ₱1 · ", "× ", "\n", "Ana: 1 ", "May ", "P1"];
    const wrap = [(s: string) => s, (s: string) => `${s.slice(0, 19_900)}\nMade with Salo`, (s: string) => `x  ₱1 ${s.slice(0, 19_900)}\nMade with Salo`, (s: string) => `|Name|Total|\n|Ana ${s.slice(0, 19_900)}|1|`];
    const started = Date.now();
    for (const unit of units) for (const around of wrap) readBill(around(fill(unit)));
    expect(Date.now() - started).toBeLessThan(5000);
  });
});

const check = (text: string) => {
  const bill = read(text);
  const choices = bill.people.map(() => ({ kind: "guest" }) as const);
  return { bill, checks: checkImport({ bill, choices, amounts: "full", currentUserId: "me", existing: [] }) };
};

describe("never guesses, never drops silently", () => {
  it.each(["Carlo - to follow", "Carlo - not yet", "Carlo (TBD)", "Carlo ?", "Carlo TBD", "Carlo"])("points out someone without a figure: %s", (line) => {
    expect(read("Agave", "Ana: ₱500", line, "Liza: ₱300").unused).toEqual([line]);
  });

  it.each(["GCash: 0917 123 4567", "GCash - 09171234567", "BPI: 1234567890", "Payment due: Dec 20", "Split 3 ways:", "Breakdown (4 pax):", "Payment details:", "GCash - Ana R.", "Note: thanks po", "Okay ba?", "Each person's share:", "**Per person (incl. 10% service):**"])("still adds up the shares next to: %s", (line) => {
    expect(mayHideSomeone(read("Dinner", line, "Ana: ₱500", "Liza: ₱300", line))).toBe(false);
  });

  it.each(["Ana Reyes:", "Maya:", "Bill:", "Carlo: to follow", "Carlo: (not yet)", "Ben: libre", "Ana 2k", "Ana 2026", "Carlo - to follow", "Carlo TBD", "Carlo ?"])("doesn't add up the shares next to: %s", (line) => {
    expect(mayHideSomeone(read("Dinner", "Ben: ₱500", line))).toBe(true);
  });

  it("reads an amount with what it includes in brackets, but not with a deduction", () => {
    expect(rows(read("Ana: ₱586.82 (incl. 10% service)", "Liza: ₱440 (1/4 share)", "Ben: ₱500 (50 less)"))).toEqual([["Ana", 58682], ["Liza", 44000], ["Ben", null]]);
  });

  it("takes a heading with a bare year as the title, and a list line as a person", () => {
    expect(read("Christmas Party - 2026", "", "Ana: ₱1")).toMatchObject({ title: "Christmas Party - 2026", people: [{ name: "Ana" }] });
    expect(read("## Christmas Party – 2026", "Ana: ₱1").people).toHaveLength(1);
    expect(read("**Christmas Party - 2026**", "- Ana: ₱1").people).toHaveLength(1);
    expect(rows(read("Ana - 2026", "Liza - 300"))).toEqual([["Ana", 202600], ["Liza", 30000]]);
  });

  it.each(["null", '"TBD"', '""', '"300 + tip"', '"$10"', "333.333"])("keeps a person whose JSON amount is %s", (value) => {
    const people = [["Ana", 30000], ["Ben", 20000], ["Carlo", null]];
    expect(rows(read(`{"shares":{"Ana":300,"Ben":200,"Carlo":${value}}}`))).toEqual(people);
    expect(rows(read(`{"Ana":300,"Ben":200,"Carlo":${value}}`))).toEqual(people);
  });

  it("finds the shares among other JSON objects, and never reads JSON as chat", () => {
    expect(rows(read('{"total":500,"payment":{"gcash":"09171234567","bpi":"1234567890"},"split":{"Ana":300,"Liza":200}}'))).toEqual([["Ana", 30000], ["Liza", 20000]]);
    expect(rows(read('{"total":500,"payment":{"gcash":"09171234567","bpi":"1234567890"},"owes":{"Ana":300,"Liza":200}}'))).toEqual([["Ana", 30000], ["Liza", 20000]]);
    expect(rows(read('{"total":300,"shares":{"Ana":300}}'))).toEqual([["Ana", 30000]]);
    expect(rows(read('{"shares":{"Ana":300,"Carlo":null}}'))).toEqual([["Ana", 30000], ["Carlo", null]]);
    expect(readBill('{"meta":{"pax":2,"table":["x"]}}').ok).toBe(false);
  });

  it.each([
    '{"total":400,"summary":{"food":350,"serviceCharge":50},"Ana":100,"Liza":300}',
    '{"Ana":100,"Liza":300,"payment":{"bpi":1234567,"bdo":7654321}}',
    '{"shared_items":{"pizza":300,"beer":100},"per_person":{"Ana":100,"Liza":300}}',
    '{"amounts":{"Ana":100,"Liza":300},"payments":{"Ana":100,"Liza":0,"Cy":0}}',
    '{"items":{"Sisig":200,"Rice":50,"Tea":30},"amounts":{"Ana":100,"Liza":300}}',
    '{"sharedItems":{"Sisig":200,"Rice":50,"Tea":30},"totals":{"Ana":100,"Liza":300}}',
    '{"items":[{"name":"Sisig","amount":200}],"people":{"Ana":100,"Liza":300}}',
    '{"items":[{"name":"Sisig","amount":400}],"people":[{"name":"Ana","amount":100},{"name":"Liza","amount":300}]}',
    '{"Ana":100,"Liza":300,"payments":[{"name":"Ana","amount":100}]}',
    '{"Ana":100,"Liza":300,"items":[{"name":"Sisig","amount":400}]}',
    '{"table":5,"pax":2,"orders":[{"name":"Ana","amount":100},{"name":"Liza","amount":300}]}',
    '{"items":{"pizza":300,"beer":100},"owes":{"Ana":100,"Liza":300}}',
  ])("prefers the people to other groups of figures: %s", (text) => {
    expect(rows(read(text))).toEqual([["Ana", 10000], ["Liza", 30000]]);
  });

  it("picks the people out of a JSON object with other figures in it", () => {
    expect(rows(read('{"total":500,"summary":{"total":500,"service":50},"meta":{"pax":2},"shares":{"Ana":300,"Liza":200}}'))).toEqual([["Ana", 30000], ["Liza", 20000]]);
  });

  it.each(["Ana Reyes:", "Ana Reyes - pending"])("points out a name with nothing after it: %s", (line) => {
    const bill = read("Coffee", line, "Ben: ₱150", line);
    expect(bill.title).toBe("Coffee");
    expect(bill.unused).toEqual([line, line]);
  });

  it("reads long full names, but not a sentence", () => {
    const long = "Maximo Bartolome Dela Cruz-Villareal de los Santos III";
    const bill = read(`${long}: ₱1,234.00`, "Liza: ₱1", "Please send your share to my account before Friday: ₱500");
    expect(rows(bill)).toEqual([[long, 123400], ["Liza", 100]]);
    expect(bill.unused).toHaveLength(1);
  });

  it("prefers the heading with the date to an introduction", () => {
    expect(read("Here is the breakdown:", "Dinner – December 17, 2026", "Liza: ₱1")).toMatchObject({ title: "Dinner", date: "December 17, 2026" });
  });

  it("reads name-to-amount pairs inside a JSON object", () => {
    expect(rows(read('{"title":"Lunch","total":300,"shares":{"Ana":100,"Liza":200}}'))).toEqual([["Ana", 10000], ["Liza", 20000]]);
  });

  it.each(["Ana: 2 beers 300", "Ben: 1 pizza 350", "Ana - 3 orders, 750", "Ana: 1 500", "Ana: 500, 300", "Ana: 250 x 2", "Ana = 450 + 50", "Ana: 500 less 50", "Ana: ₱500 less 20%", "Ana 500 - 300"])(
    "gives no amount when numbers follow the amount: %s",
    (line) => expect(read(line).people.map((p) => p.amountMinor)).toEqual([null]),
  );

  it("keeps a single amount after = and harmless words", () => {
    expect(rows(read("Ana: 450 + 50 = 500", "Liza: 500 thanks", "JD: 500pesos", "Ben: 500 pesos", "Guest 2: 300"))).toEqual([["Ana", 50000], ["Liza", 50000], ["JD", 50000], ["Ben", 50000], ["Guest 2", 30000]]);
  });

  it.each([["Ana: 1.5k", "Ana"], ["Ana: 1000/2", "Ana"], ["Ana: 1/2", "Ana"], ["Liza: no prices yet", "Liza"]])("keeps the person of %s, with no amount", (line, name) => {
    expect(rows(read("Bea: 100", line))).toEqual([["Bea", 10000], [name, null]]);
  });

  it.each(["500 - Ana", "Ana 2k"])("lists %s and leaves the total blank", (line) => {
    const { bill, checks } = check(`Bea: 100\n${line}`);
    expect(bill.unused).toEqual([line]);
    expect(checks.total?.message).toBe("Some lines weren't used, so the total is left blank.");
  });

  it("reads a name and an amount with only a space between them", () => {
    expect(rows(read("Lunch", "Ana 500", "- Liza Reyes 1,250", "Mark 75", "Augusto 20", "Junjun 30"))).toEqual([["Ana", 50000], ["Liza Reyes", 125000], ["Mark", 7500], ["Augusto", 2000], ["Junjun", 3000]]);
  });

  it.each(["Christmas Party 2026", "Dinner for 4", "Lunch at 12", "Dinner Dec 17", "GCash 09171234567", "BPI 1234567890", "Split 3", "Hati sa 4", "Ana 2 beers 300"])("doesn't bill anyone the number in: %s", (line) => {
    const amounts = read(line, "Ben 100").people.filter((p) => p.amountMinor !== null);
    expect(amounts.map((p) => p.name)).toEqual(["Ben"]);
  });

  it("doesn't take Mark, May, Marie or Tagalog \"may\" for a month", () => {
    expect(rows(read("Mia: 50 may kulang pa", "May: 20", "Mara - 30", "Marie 12.50"))).toEqual([["Mia", 5000], ["May", 2000], ["Mara", 3000], ["Marie", 1250]]);
    expect(read("GCash: 09171234567", "Date: 12/17", "Pay by Dec 20", "Ana: 100").unused).toEqual([]);
  });

  it.each(["Ana: 20€", "Ana: 30 USD", "Ana: 3000 yen", "Ana: 30USD", "Ana: 20 $", "Ana: 20 £", "Ana: 20 ¥", "Ana: 9 EUR", "Ana: 9 JPY", "Ana: 9 SGD", "Ana: 9 HKD", "Ana: 9 KRW", "Ana: 9 dollars", "Ana: 9 euros", "Ana: 9 won"])(
    "can't read another currency written after the number: %s",
    (line) => expect(rows(read(line))).toEqual([["Ana", null]]),
  );

  it("takes pesos after the number, and no other currency in a cell or a column name", () => {
    expect(rows(read("Ana: 100 PHP", "Liza: 100 Php"))).toEqual([["Ana", 10000], ["Liza", 10000]]);
    expect(rows(read("Name,Total", "Ana,20€", "Liza,30 USD", "JD,50 pesos"))).toEqual([["Ana", null], ["Liza", null], ["JD", 5000]]);
    expect(rows(read("| Name | Total (USD) |", "|---|---|", "| Ana | 20 |"))).toEqual([["Ana", null]]);
  });

  const table = (head: string, ...body: string[]) => [head, ...body].join("\n");
  it.each([
    ["Grand Total", table("Name|Amount|Service Charge|VAT|Grand Total", "Ana|80|8|12|100")],
    ["Total Due", table("Name|Food|Service Fee|Total Due", "Ana|90|10|100")],
    ["tip then Grand Total", table("Name,Amount,Tip,Grand Total", "Ana,90,10,100")],
    ["Net", table("Name,Total,Discount,Net", "Ana,120,20,100")],
    ["Amount Owed", table("Name|Subtotal|Amount Owed", "Ana|90|100")],
    ["JSON share", '[{"name":"Ana","food":60,"drinks":40,"share":100}]'],
  ])("takes the final column: %s", (_, text) => {
    const markdown = text.startsWith("Name|") ? text.split("\n").map((l) => `|${l}|`).join("\n") : text;
    expect(rows(read(markdown))).toEqual([["Ana", 10000]]);
  });

  it.each([
    ["tabs", "Name\tFood\tDrinks\nAna\t90\t10\nTotal\t90\t10", "Drinks"],
    ["table", "| Name | Food | Corkage |\n|---|---|---|\n| Ana | 90 | 10 |", "Corkage"],
    ["JSON", '[{"name":"Ana","food":90,"drinks":10}]', "drinks"],
    ["share beside service", "Name,Share,Service\nAna,90,10", "Share"],
  ])("leaves amounts blank and names the column it didn't understand: %s", (_, text, column) => {
    const { bill, checks } = check(text);
    expect([rows(bill), bill.totalMinor]).toEqual([[["Ana", null]], null]);
    expect(checks.notes.join()).toContain(`column "${column}"`);
  });

  it("adds every charge column, and takes a total row only through the final column", () => {
    const bill = read("Name,Food,Service fee,VAT,Tip,Delivery", "Ana,100,10,12,5,3", "Total,100,10,12,5,3");
    expect([rows(bill), bill.totalMinor, bill.totalUnread]).toEqual([[["Ana", 13000]], null, true]);
    expect(read("Name,Food,Total", "Ana,90,100", "Total,100,").totalMinor).toBeNull();
  });

  it.each(["Total: ₱1,100 (₱1,000 food + ₱100 service)", "Total: 1000 + 100 service", "Total amount paid: 1100", "Total: $20", "Total: 2k"])(
    "leaves the total blank when it can't read the total line: %s",
    (line) => {
      const { bill, checks } = check(`Ana: 100\n${line}`);
      expect([rows(bill), bill.totalMinor, checks.total?.message]).toEqual([[["Ana", 10000]], null, "We couldn't read the total in the text, so it is left blank."]);
    },
  );

  it("reads a total with no colon, and lists other Total lines", () => {
    expect(read("Ana: 100", "Total 1100").totalMinor).toBe(110000);
    expect(read("Ana: 100", "Total food: 90", "Total per person: 100").unused).toEqual(["Total food: 90", "Total per person: 100"]);
    expect(read('{"people":[{"name":"Ana","amount":1}],"total":"$20"}')).toMatchObject({ totalMinor: null, totalUnread: true });
  });

  it("keeps the rows above an unquoted thousands amount in a CSV with no header", () => {
    expect(rows(read("Liza,100", "JD,12,345", "Bea,300", "Gio,5"))).toEqual([["Liza", 10000], ["JD", null], ["Bea", 30000], ["Gio", 500]]);
  });

  it("treats a cut-off Salo text as unfinished", () => {
    for (const text of ["Ana  ₱538.72 + ₱48.10 service = ₱586.82 so far\nLiza  no prices yet", "Ana: 100\nNot yet settled:", "Ana: 100\nService charge not split yet."]) {
      expect(read(text).openPoints.length, text).toBeGreaterThan(0);
    }
    expect(rows(read("Ana  ₱538.72 + ₱48.10 service = ₱586.82 so far", "Liza  no prices yet"))).toEqual([["Ana", 58682], ["Liza", null]]);
  });

  it.each(["Liza: TBD", "Liza: ?", "Liza: -", "Liza: ₱", "Liza - tba"])("keeps the person of a placeholder line: %s", (line) => {
    expect(rows(read("Bea: 100", line))).toEqual([["Bea", 10000], ["Liza", null]]);
  });

  it.each(["Ana: 1.5 k", "Ana: 500 k", "Ana: 500 + tip", "Ana: 500?", "Ana, Liza, JD: 300 each"])("gives no amount to %s", (line) => {
    expect(read(line).people.map((p) => p.amountMinor)).toEqual([null]);
  });

  it("lists what it can't place: worded amounts and a second person on a line", () => {
    expect(read("Ana: 100", "Ben: tatlong daan").unused).toEqual(["Ben: tatlong daan"]);
    expect(read("Ana: 500, Ben: 300").unused).toEqual(["Ana: 500, Ben: 300"]);
  });

  it("knows discounts and totals by their other names, and account numbers aren't amounts", () => {
    const bill = read("Ana: 500", "Less: 50", "Kabuuan: 450", "BPI: 1234567890");
    expect([rows(bill), bill.totalMinor, bill.charges.map((c) => c.kind)]).toEqual([[["Ana", 50000]], 45000, ["discount"]]);
  });

  it("keeps a headerless CSV row with words after its amount", () => {
    expect(rows(read("Liza,100", "JD,300 kulang", "Bea,300", "Gio,5"))).toEqual([["Liza", 10000], ["JD", null], ["Bea", 30000], ["Gio", 500]]);
  });
});
