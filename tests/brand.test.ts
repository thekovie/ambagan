import { describe, expect, it } from "vitest";
import { getBrand } from "@/lib/brand";

describe("getBrand", () => {
  it("names the owner everywhere when set", () => {
    const b = getBrand({ INSTANCE_OWNER: "Kovie" });
    expect(b.siteTitle).toBe("Ambagan — Kovie's Shared Expense & Payment Tracker");
    expect(b.signInDescription).toBe("A little space for Kovie and friends to split bills, share expenses, and settle payments.");
    expect(b.description).toBe("A private, invitation-only platform managed by Kovie for splitting group expenses, tracking shared subscriptions, and settling payments among friends.");
    expect(b.disclaimer).toBe("This instance of ambagan is privately managed by Kovie for friends and invited members. Public registration and the creation of independent groups are not available.");
    expect(b.tagline).toBe("Split it, settle it.");
  });

  it.each([{}, { INSTANCE_OWNER: "" }, { INSTANCE_OWNER: "   " }])("is generic when the owner is unset or blank (%j)", (env) => {
    const b = getBrand(env);
    expect(b.owner).toBeUndefined();
    expect(b.siteTitle).toBe("Ambagan — Shared Expense & Payment Tracker");
    expect(b.signInDescription).toBe("A little space for friends to split bills, share expenses, and settle payments.");
    expect(b.description).toBe("A private, invitation-only platform for splitting group expenses, tracking shared subscriptions, and settling payments among friends.");
    expect(b.disclaimer).toBe("A private ambagan instance for friends and invited members. Public registration and the creation of independent groups are not available.");
  });
});
