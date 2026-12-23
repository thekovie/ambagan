import { describe, expect, it } from "vitest";
import { shareMessage, type MessageReader, type MessageShare } from "@/lib/share-message";

const NOW = new Date("2026-12-23T04:00:00Z");
const day = (date: string) => new Date(`${date}T23:59:00+08:00`);
const ana: MessageReader = { name: "Ana Cruz", isGuest: false, dashboardLink: "https://app.test/dashboard" };
const guest: MessageReader = { ...ana, isGuest: true };
const share = (over: Partial<MessageShare> = {}): MessageShare => ({
  status: "UNPAID",
  isBill: true,
  subscriptionName: "Beach trip",
  periodLabel: "December 2026",
  currency: "PHP",
  amountMinor: 50000,
  outstandingMinor: 50000,
  receivedMinor: 0,
  dueAt: day("2026-12-30"),
  edited: false,
  link: "https://app.test/s/a",
  ...over,
});
const one = (over: Partial<MessageShare> = {}) => shareMessage(ana, [share(over)], NOW);
const TAIL = "See how it was split and how to pay: https://app.test/s/a";
const partly = { outstandingMinor: 20000, receivedMinor: 30000 };
const late = { status: "OVERDUE" as const, dueAt: day("2026-12-19") };

describe("shareMessage", () => {
  it("words one share by where it stands", () => {
    expect(one()).toBe(`Hi Ana! Your ambag for Beach trip is ₱500.00, due Dec 30, 2026. ${TAIL}`);
    expect(one({ edited: true })).toBe(`Hi Ana! Beach trip was updated. Your share is now ₱500.00, due Dec 30, 2026. ${TAIL}`);
    expect(one(partly)).toBe(`Hi Ana! We got your ₱300.00 for Beach trip, thank you. ₱200.00 is left, due Dec 30, 2026. ${TAIL}`);
    expect(one(late)).toBe(`Hi Ana! A reminder: ₱500.00 for Beach trip was due Dec 19, 2026. ${TAIL}`);
    expect(one({ ...late, ...partly })).toBe(`Hi Ana! A reminder: ₱200.00 left of ₱500.00 for Beach trip was due Dec 19, 2026. ${TAIL}`);
    expect(one({ status: "PAID", outstandingMinor: 0, receivedMinor: 45000 })).toBe(
      "Hi Ana! We got your ₱450.00 for Beach trip. All settled, thank you! https://app.test/s/a",
    );
  });

  it("calls a monthly statement by its plan and month", () => {
    expect(one({ isBill: false, subscriptionName: "Spotify", periodLabel: "October 2026" })).toBe(
      `Hi Ana! Your Spotify October 2026 share is ₱500.00, due Dec 30, 2026. ${TAIL}`,
    );
  });

  it("says nothing about a share that is waiting, cancelled, or settled with no money", () => {
    for (const status of ["UNDER_VERIFICATION", "CANCELLED"] as const) expect(one({ status })).toBeNull();
    expect(one({ status: "PAID", outstandingMinor: 0 })).toBeNull();
    expect(shareMessage(ana, [], NOW)).toBeNull();
  });

  it("lists several overdue first, with one dashboard link for a member and each link for a guest", () => {
    const shares = [
      share({ subscriptionName: "Dinner", link: "https://app.test/s/b", outstandingMinor: 104900, amountMinor: 104900 }),
      share(late),
      share({ status: "UNDER_VERIFICATION", subscriptionName: "Waiting" }),
    ];
    expect(shareMessage(ana, shares, NOW)).toBe(
      [
        "Hi Ana! You still have ₱1,549.00 to pay on Ambagan:",
        "Beach trip: ₱500.00, was due Dec 19, 2026",
        "Dinner: ₱1,049.00, due Dec 30, 2026",
        "See how to pay: https://app.test/dashboard",
      ].join("\n"),
    );
    const forGuest = shareMessage(guest, shares, NOW)!.split("\n");
    expect(forGuest.slice(1)).toEqual([
      "Beach trip: ₱500.00, was due Dec 19, 2026 https://app.test/s/a",
      "Dinner: ₱1,049.00, due Dec 30, 2026 https://app.test/s/b",
    ]);
  });
});
