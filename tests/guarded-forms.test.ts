import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/** A form action that throws lands the person on the error page; guardAction keeps the form and says what happened. */
function tsxUnder(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return tsxUnder(full);
    return entry.name.endsWith(".tsx") ? [full] : [];
  });
}

describe("forms", () => {
  const calls = tsxUnder(path.join(process.cwd(), "src")).flatMap((file) => {
    const source = fs.readFileSync(file, "utf8");
    return [...source.matchAll(/useActionState<[^>]*>\(([^\n]*)/g)].map((m) => ({ file: path.relative(process.cwd(), file), arg: m[1] }));
  });

  it("finds the forms (so this can't pass by checking nothing)", () => {
    expect(calls.length).toBeGreaterThan(20);
  });

  it("wrap every useActionState action in guardAction", () => {
    const bare = calls.filter((c) => !/guard/i.test(c.arg));
    expect(bare.map((c) => `${c.file}: ${c.arg}`)).toEqual([]);
  });
});
