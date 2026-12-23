import type { PaymentMethod } from "@/server/payments/methods";

/** What a method card needs: no secrets, no admin fields. */
export interface MethodCard {
  id: string;
  label: string;
  accountName: string | null;
  accountNumber: string | null;
  instructions: string | null;
  hasQr: boolean;
}

export const methodCard = (m: PaymentMethod): MethodCard => ({
  id: m.id,
  label: m.label,
  accountName: m.accountName,
  accountNumber: m.accountNumber,
  instructions: m.instructions,
  hasQr: Boolean(m.qrFile),
});
