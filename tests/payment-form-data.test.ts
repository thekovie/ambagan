import { describe, expect, it } from "vitest";
import { parseRevision } from "@/server/payments/form-data";

const form = (value?: string) => {
  const f = new FormData();
  if (value !== undefined) f.set("expectedRevision", value);
  return f;
};

describe("parseRevision", () => {
  it("reads the revision the form was opened at", () => expect(parseRevision(form("3"))).toBe(3));
  it("treats a missing field as no check, not revision 0", () => expect(parseRevision(form())).toBeNull());
  it.each(["", "abc", "1.5"])("treats %j as no check", (v) => expect(parseRevision(form(v))).toBeNull());
});
