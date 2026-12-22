import { beforeEach, describe, expect, it, vi } from "vitest";

const spies = vi.hoisted(() => ({
  approvePayment: vi.fn(),
  recordPayment: vi.fn(),
  waiveRest: vi.fn(),
  reversePayment: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/server/auth/session", () => ({ requireAdmin: async () => ({ id: "admin-1" }) }));
vi.mock("@/server/db/client", () => ({ getDb: () => ({}) }));
vi.mock("@/server/email/worker", () => ({ kickEmailQueue: vi.fn() }));
vi.mock("@/server/payments/record", () => ({ recordPayment: spies.recordPayment, waiveRest: spies.waiveRest }));
vi.mock("@/server/payments/reverse", () => ({ reversePayment: spies.reversePayment }));
vi.mock("@/server/payments/verify", () => ({ approvePayment: spies.approvePayment, declinePayment: vi.fn() }));

const { approvePaymentAction, recordPaymentAction, reversePaymentAction, waiveRestAction } = await import("@/app/admin/payments/actions");

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
};
const sent = (spy: ReturnType<typeof vi.fn>) => spy.mock.calls[0][1];

beforeEach(() => {
  for (const spy of Object.values(spies)) spy.mockReset().mockReturnValue({ ok: true });
});

describe("payment actions read their forms", () => {
  it("approve: pesos become centavos, a blank amount means as reported", async () => {
    await approvePaymentAction({}, form({ paymentId: "p1", amount: "1,234.50", rest: "WAIVE", adjustmentNote: "Agreed" }));
    expect(sent(spies.approvePayment)).toEqual({ paymentId: "p1", adminId: "admin-1", receivedMinor: 123450, rest: "WAIVE", adjustmentNote: "Agreed" });

    spies.approvePayment.mockClear();
    await approvePaymentAction({}, form({ paymentId: "p1", amount: "  ", rest: "nonsense" }));
    expect(sent(spies.approvePayment)).toMatchObject({ receivedMinor: undefined, rest: undefined });

    spies.approvePayment.mockClear();
    await approvePaymentAction({}, form({ paymentId: "p1", amount: "abc" }));
    expect(sent(spies.approvePayment).receivedMinor).toBeNaN();
  });

  it("record: every field arrives, and the admin comes from the session", async () => {
    const fields = {
      id: "i1",
      statementId: "s1",
      expectedOutstandingMinor: "50000",
      amount: "300",
      rest: "OWED",
      reason: "r",
      method: "CASH",
      date: "2026-10-05",
      transactionRef: "REF 1",
      payerName: "Tita Joy",
      notes: "n",
    };
    expect(await recordPaymentAction({}, form({ ...fields, adminId: "someone-else" }))).toEqual({});
    const { amount, ...rest } = fields;
    expect(amount).toBe("300");
    expect(sent(spies.recordPayment)).toEqual({ ...rest, adminId: "admin-1", expectedOutstandingMinor: 50000, amountMinor: 30000 });
  });

  it("waive and undo: fields arrive, and a refusal comes back as a message", async () => {
    await waiveRestAction({}, form({ id: "i1", statementId: "s1", expectedOutstandingMinor: "20000", reason: "Treat" }));
    expect(sent(spies.waiveRest)).toEqual({ id: "i1", statementId: "s1", expectedOutstandingMinor: 20000, reason: "Treat", adminId: "admin-1" });

    spies.reversePayment.mockReturnValue({ ok: false, error: "WAIVER_STANDS" });
    expect(await reversePaymentAction({}, form({ paymentId: "p1", reason: "Mistake" }))).toEqual({ error: "Undo the waiver first." });
    expect(sent(spies.reversePayment)).toEqual({ paymentId: "p1", adminId: "admin-1", reason: "Mistake" });
  });
});
