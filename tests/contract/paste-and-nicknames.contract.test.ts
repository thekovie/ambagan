// Golden contract for Slice 4 (paste a bill, nicknames): docs/contracts/paste-and-nicknames.md.
// Only Next's edges, the auth cookie reader and the mail hand-off are replaced; actions, database and readers are real.
import { eq } from "drizzle-orm";
import { createElement, isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  Object.assign(process.env, {
    AUTH_SECRET: "contract-paste-nicknames-secret-0123456789",
    APP_URL: "http://localhost:3300",
    ADMIN_EMAIL: "admin@e2e.test",
    NODE_ENV: "test",
  });
  return { db: null as unknown, user: null as Record<string, unknown> | null };
});

vi.mock("server-only", () => ({}));
vi.mock("@/server/db/client", async (original) => ({ ...(await original<object>()), getDb: () => h.db }));
vi.mock("@/server/auth/config", () => ({ auth: async () => (h.user ? { user: h.user } : null) }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": "10.4.0.1" }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => {
  const thrower = (tag: string) => (to?: string) => {
    throw new Error(`${tag}:${to ?? ""}`);
  };
  return {
    redirect: thrower("REDIRECT"),
    notFound: thrower("NOT_FOUND"),
    unstable_rethrow: (e: unknown) => {
      if (e instanceof Error && /^(REDIRECT|NOT_FOUND):/.test(e.message)) throw e;
    },
    useRouter: () => ({ push() {}, replace() {}, refresh() {}, back() {}, prefetch() {} }),
    usePathname: () => "/",
    useSearchParams: () => new URLSearchParams(),
  };
});
vi.mock("@/components/page-transition", () => ({ PageTransition: ({ children }: { children: unknown }) => children }));
vi.mock("@/server/email/transport", async (original) => ({ ...(await original<object>()), sendMail: async () => {} }));
vi.mock("@/server/email/worker", async (original) => ({ ...(await original<object>()), kickEmailQueue: () => {} }));

import { placeholderEmail } from "@/lib/guest";
import { fillBuilder, type AmountsMode } from "@/lib/import/fill";
import { matchNames } from "@/lib/import/match";
import { readBill } from "@/lib/import/read-bill";
import { checkImport, nicknameFor, type Choice, type ExistingAmbag } from "@/lib/import/review";
import { buildItemsSplitInput, buildSplitInput } from "@/lib/split";
import { cancelBill } from "@/server/bills";
import { listParticipants, type Participant } from "@/server/bills/queries";
import { type Db } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { updateOwnName } from "@/server/members/profile";
import { shareToken } from "@/server/share/token";
import { createTestDbWithMethod } from "../helpers/db";

const members = await import("@/app/admin/members/actions");
const ambagActions = await import("@/app/admin/ambag/actions");
const newAmbagPage = (await import("@/app/admin/ambag/new/page")).default;
const membersPage = (await import("@/app/admin/members/page")).default;
const dashboardPage = (await import("@/app/(member)/dashboard/page")).default;
const statementsPage = (await import("@/app/(member)/statements/page")).default;
const statementPage = (await import("@/app/(member)/statements/[id]/page")).default;
const payPage = (await import("@/app/(member)/pay/[statementId]/page")).default;
const paymentsPage = (await import("@/app/(member)/payments/page")).default;
const settingsPage = (await import("@/app/(member)/settings/page")).default;
const sharePage = (await import("@/app/s/[token]/page")).default;
const { BillBuilder } = await import("@/app/admin/ambag/new/bill-builder");

vi.setConfig({ testTimeout: 30_000 });

const DEADLINE_MS = 15_000;
/** Races an awaited call against a deadline that names the scenario. */
const within = <T>(scenario: string, work: Promise<T> | T): Promise<T> => {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([
    Promise.resolve(work),
    new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(`DEADLINE ${DEADLINE_MS}ms: ${scenario}`)), DEADLINE_MS))),
  ]).finally(() => clearTimeout(timer));
};

// ---------------------------------------------------------------- Salo texts, printed by Salo's own code (made-up names)
type SaloText = { text: string; shares?: [string, number][]; total?: number };
const SALO: Record<string, SaloText> = {
  PLAIN: {"text":"Agave · Thu, Dec 17\n\nAna  ₱538.72 + ₱48.10 service = ₱586.82\nLiza  ₱538.70 + ₱48.09 service = ₱586.79\nJD  ₱538.72 + ₱48.10 service = ₱586.82\n\nTotal ₱1,760.43\nMade with Salo","shares":[["Ana",58682],["Liza",58679],["JD",58682]],"total":176043},
  NOSERVICE: {"text":"Agave · Thu, Dec 17\n\nAna  ₱538.72\nLiza  ₱538.70\nJD  ₱538.72\n\nTotal ₱1,616.14\nMade with Salo","shares":[["Ana",53872],["Liza",53870],["JD",53872]],"total":161614},
  LABELS: {"text":"Agave · Thu, Dec 17\n\nAna  ₱538.72 + ₱48.10 service − ₱50.00 voucher ₱100 = less · Total ₱999.00 + ₱33.34 corkage 2 x ₱50 · Total: 9 🎂 = ₱570.16\nLiza  ₱538.70 + ₱48.09 service + ₱33.34 corkage 2 x ₱50 · Total: 9 🎂 − ₱107.74 senior citizen discount = ₱512.39\nJD  ₱538.72 + ₱48.10 service + ₱33.33 corkage 2 x ₱50 · Total: 9 🎂 = ₱620.15\n\nTotal ₱1,702.70\nMade with Salo","shares":[["Ana",57016],["Liza",51239],["JD",62015]],"total":170270},
  TRICKY: {"text":"Samgyup ₱499 · Total 2 · Thu, Dec 17\n\nAna = 2  ₱100.00 + ₱4.26 service = ₱104.26\nTotal Tina  ₱101.37 + ₱4.32 service = ₱105.69\nJo 2 🎉  ₱102.74 + ₱4.37 service = ₱107.11\nBea · Cruz  ₱104.11 + ₱4.43 service = ₱108.54\nSubtotal Sam  ₱105.48 + ₱4.49 service = ₱109.97\nService Sid  ₱106.85 + ₱4.55 service = ₱111.40\nPaid Pia  ₱108.22 + ₱4.61 service = ₱112.83\nRex: 500  ₱109.59 + ₱4.66 service = ₱114.25\nMia (vip)  ₱110.96 + ₱4.72 service = ₱115.68\nAna  ₱112.33 + ₱4.78 service = ₱117.11\nAna (2)  ₱113.70 + ₱4.84 service = ₱118.54\n\nTotal ₱1,225.38\nMade with Salo","shares":[["Ana = 2",10426],["Total Tina",10569],["Jo 2 🎉",10711],["Bea · Cruz",10854],["Subtotal Sam",10997],["Service Sid",11140],["Paid Pia",11283],["Rex: 500",11425],["Mia (vip)",11568],["Ana",11711],["Ana (2)",11854]],"total":122538},
  PESONAME: {"text":"Agave · Thu, Dec 17\n\nAna  ₱538.72 + ₱48.10 service = ₱586.82\n₱aulo  ₱538.70 + ₱48.09 service = ₱586.79\nKim  ₱538.72 + ₱48.10 service = ₱586.82\n\nTotal ₱1,760.43\nMade with Salo","shares":[["Ana",58682],["₱aulo",58679],["Kim",58682]],"total":176043},
  WORDNAMES: {"text":"Agave · Thu, Dec 17\n\nAna  ₱100.00\nTotal  ₱101.00\nDiscount  ₱102.00\nOrders  ₱103.00\nReceipt  ₱104.00\nPayments  ₱105.00\nTip  ₱106.00\nDelivery  ₱107.00\nVAT  ₱108.00\nGrand Total  ₱109.00\n\nTotal ₱1,045.00\nMade with Salo","shares":[["Ana",10000],["Total",10100],["Discount",10200],["Orders",10300],["Receipt",10400],["Payments",10500],["Tip",10600],["Delivery",10700],["VAT",10800],["Grand Total",10900]],"total":104500},
  PAID: {"text":"Agave · Thu, Dec 17\n\nAna  ₱538.72 + ₱48.10 service = ₱586.82\nLiza  ₱538.70 + ₱48.09 service = ₱586.79\nJD  ₱538.72 + ₱48.10 service = ₱586.82\n\nTotal ₱1,760.43\n\nOrders\nRound 1\n  Ana: Sisig ×1\n  Liza: Pancit ×1\n  JD: Tea ×1\n\nServed\n  0 of 3 plates served\n  Not served: Sisig ×1, Pancit ×1, Tea ×1\n\nReceipt\n  Receipt total not entered\n\nPayments\n  Ana paid ₱0.00 · ₱586.82 left\n  Liza paid ₱586.79 · paid\n  JD paid ₱0.00 · ₱586.82 left\n\nMade with Salo","shares":[["Ana",58682],["Liza",58679],["JD",58682]],"total":176043},
  PARTIAL: {"text":"Agave · Thu, Dec 17\n\nAna  ₱538.72 + ₱48.10 service = ₱586.82\nLiza  ₱538.70 + ₱48.09 service = ₱586.79\nJD  ₱538.72 + ₱48.10 service = ₱586.82\n\nTotal ₱1,760.43\n\nOrders\nRound 1\n  Ana: Sisig ×1\n  Liza: Pancit ×1\n  JD: Tea ×1\n\nServed\n  0 of 3 plates served\n  Not served: Sisig ×1, Pancit ×1, Tea ×1\n\nReceipt\n  Receipt total not entered\n\nPayments\n  Ana paid ₱0.00 · ₱586.82 left\n  Liza paid ₱100.00 · ₱486.79 left\n  JD paid ₱300.00 · ₱286.82 left\n\nMade with Salo","shares":[["Ana",58682],["Liza",58679],["JD",58682]],"total":176043},
  OVERPAID: {"text":"Agave · Thu, Dec 17\n\nAna  ₱538.72 + ₱48.10 service = ₱586.82\nLiza  ₱538.70 + ₱48.09 service = ₱586.79\nJD  ₱538.72 + ₱48.10 service = ₱586.82\n\nTotal ₱1,760.43\n\nOrders\nRound 1\n  Ana: Sisig ×1\n  Liza: Pancit ×1\n  JD: Tea ×1\n\nServed\n  0 of 3 plates served\n  Not served: Sisig ×1, Pancit ×1, Tea ×1\n\nReceipt\n  Receipt total not entered\n\nPayments\n  Ana paid ₱0.00 · ₱586.82 left\n  Liza paid ₱700.00 · paid\n  JD paid ₱0.00 · ₱586.82 left\n\nMade with Salo","shares":[["Ana",58682],["Liza",58679],["JD",58682]],"total":176043},
  UNRECORDED: {"text":"Agave · Thu, Dec 17\n\nAna  ₱538.72 + ₱48.10 service = ₱586.82\nLiza  ₱538.70 + ₱48.09 service = ₱586.79\nJD  ₱538.72 + ₱48.10 service = ₱586.82\n\nTotal ₱1,760.43\n\nOrders\nRound 1\n  Ana: Sisig ×1\n  Liza: Pancit ×1\n  JD: Tea ×1\n\nServed\n  0 of 3 plates served\n  Not served: Sisig ×1, Pancit ×1, Tea ×1\n\nReceipt\n  Receipt total not entered\n\nPayments\n  None recorded\n\nMade with Salo","shares":[["Ana",58682],["Liza",58679],["JD",58682]],"total":176043},
  PAIDSOFAR: {"text":"Agave · Thu, Dec 17\n\nAna  ₱538.72 so far\nLiza  ₱538.70 so far\nJD  ₱538.72 so far\n\nService charge not entered yet, so these are food only.\n\nNot yet settled:\n  Extra ×1 (Liza), no price\n\nTotal not final: 1 dish no price, service charge not entered\n\nOrders\nRound 1\n  Ana: Sisig ×1\n  Liza: Pancit ×1, Extra ×1\n  JD: Tea ×1\n\nServed\n  0 of 4 plates served\n  Not served: Sisig ×1, Pancit ×1, Tea ×1, Extra ×1\n\nReceipt\n  Receipt total not entered\n\nPayments\n  Ana paid ₱0.00 · balance waits for prices\n  Liza paid ₱538.70 · balance waits for prices\n  JD paid ₱0.00 · balance waits for prices\n\nMade with Salo","shares":[["Ana",53872],["Liza",53870],["JD",53872]],"total":161614},
  NOPRICES: {"text":"Agave · Thu, Dec 17\n\nAna  no prices yet\nLiza  no prices yet\nJD  no prices yet\n\nService charge not entered yet, so these are food only.\n\nNot yet settled:\n  Sisig ×1 (Ana), no price\n  Pancit ×1 (Liza), no price\n  Tea ×1 (JD), no price\n\nTotal not final: 3 dishes no price, service charge not entered\nMade with Salo","shares":[["Ana",0],["Liza",0],["JD",0]],"total":0},
  ONEUNPRICED: {"text":"Agave · Thu, Dec 17\n\nAna  ₱538.72 so far\nLiza  no prices yet\nJD  ₱538.72 so far\n\nService charge not entered yet, so these are food only.\n\nNot yet settled:\n  Pancit ×1 (Liza), no price\n\nTotal not final: 1 dish no price, service charge not entered\nMade with Salo","shares":[["Ana",53872],["Liza",0],["JD",53872]],"total":107744},
  SHARED: {"text":"Agave · Thu, Dec 17\n\nAna  ₱538.72 so far\nLiza  ₱538.70 so far\nJD  ₱538.72 so far\n\nService charge not split yet, so these are food only.\n\nNot yet settled:\n  Siomai = ₱50 ×1 (Whole table)\n\nTotal not final: 1 shared dish has no payer\nMade with Salo","shares":[["Ana",53872],["Liza",53870],["JD",53872]],"total":196043},
  NOSVC: {"text":"Agave · Thu, Dec 17\n\nAna  ₱538.72 so far\nLiza  ₱538.70 so far\nJD  ₱538.72 so far\n\nService charge not entered yet, so these are food only.\n\nTotal not final: service charge not entered\nMade with Salo","shares":[["Ana",53872],["Liza",53870],["JD",53872]],"total":161614},
  UNSPLIT: {"text":"Agave · Thu, Dec 17\n\nAna  ₱538.72 so far\nLiza  ₱538.70 so far\nJD  ₱538.72 so far\n\nService charge not split yet, so these are food only.\n\nNot yet settled:\n  Rice ×1 (Whole table)\n\nTotal not final: 1 shared dish has no payer\nMade with Salo","shares":[["Ana",53872],["Liza",53870],["JD",53872]],"total":185043},
  UNASSIGNEDADJ: {"text":"Agave · Thu, Dec 17\n\nAna  ₱538.72 + ₱48.10 service = ₱586.82 so far\nLiza  ₱538.70 + ₱48.09 service = ₱586.79 so far\nJD  ₱538.72 + ₱48.10 service = ₱586.82 so far\n\nNot assigned: promo −₱100.00\n\nTotal not final: an adjustment isn't assigned\nMade with Salo","shares":[["Ana",58682],["Liza",58679],["JD",58682]],"total":166043},
  FLAGGEDADJ: {"text":"Agave · Thu, Dec 17\n\nAna  ₱538.72 + ₱48.10 service = ₱586.82 so far\nLiza  ₱538.70 + ₱48.09 service = ₱586.79 so far\nJD  ₱538.72 + ₱48.10 service = ₱586.82 so far\n\nTotal not final: an adjustment needs fixing\nMade with Salo","shares":[["Ana",58682],["Liza",58679],["JD",58682]],"total":-9823956},
  PENDING: {"text":"Agave · Thu, Dec 17\n\nAna  ₱538.72 so far\nLiza  ₱538.70 so far\nJD  ₱538.72 so far\n\nService charge not split yet, so these are food only.\n\nTotal not final: a change is pending with the waiter\nMade with Salo","shares":[["Ana",53872],["Liza",53870],["JD",53872]],"total":176043},
  LEFT: {"text":"Agave · Thu, Dec 17\n\nAna  ₱538.72\nLiza  ₱538.70\nJD  ₱538.72\nGio (left)  ₱80.00\n\nTotal ₱1,696.14\nMade with Salo","shares":[["Ana",53872],["Liza",53870],["JD",53872],["Gio (left)",8000]],"total":169614},
  ORDERS: {"text":"Agave · Thu, Dec 17\nWho ordered what (round 1)\n\nAna (host): 2 items\n  Sisig ₱350 ×2\n\nLiza Ramos: 2 items\n  Pancit = 100 ×1\n  Total ×1\n\nJD: 1 item\n  Tea ×1\n\nBarkada (shared by Liza Ramos, JD): 1 item\n  Nachos ×1\n\nWhole table (shared by the table): 5 items\n  Rice ×5\n\nNot assigned (not assigned to anyone): 1 item\n  Ice ×1\n\nTotal: 12 items · no prices included\nMade with Salo"},
  BIG: {"text":"Agave · Thu, Dec 17\n\nPalA Santos  ₱1,234.00 + ₱49.99 service = ₱1,283.99\nPalB Santos  ₱1,234.01 + ₱50.00 service = ₱1,284.01\nPalC Santos  ₱1,234.02 + ₱50.00 service = ₱1,284.02\nPalD Santos  ₱1,234.03 + ₱50.00 service = ₱1,284.03\nPalE Santos  ₱1,234.04 + ₱50.00 service = ₱1,284.04\nPalF Santos  ₱1,234.05 + ₱50.00 service = ₱1,284.05\nPalG Santos  ₱1,234.06 + ₱50.00 service = ₱1,284.06\nPalH Santos  ₱1,234.07 + ₱50.00 service = ₱1,284.07\nPalI Santos  ₱1,234.08 + ₱50.00 service = ₱1,284.08\nPalJ Santos  ₱1,234.09 + ₱50.00 service = ₱1,284.09\nPalK Santos  ₱1,234.10 + ₱50.00 service = ₱1,284.10\nPalL Santos  ₱1,234.11 + ₱50.00 service = ₱1,284.11\nPalM Santos  ₱1,234.12 + ₱50.00 service = ₱1,284.12\nPalN Santos  ₱1,234.13 + ₱50.00 service = ₱1,284.13\nPalO Santos  ₱1,234.14 + ₱50.00 service = ₱1,284.14\nPalP Santos  ₱1,234.15 + ₱50.00 service = ₱1,284.15\nPalQ Santos  ₱1,234.16 + ₱50.00 service = ₱1,284.16\nPalR Santos  ₱1,234.17 + ₱50.00 service = ₱1,284.17\nPalS Santos  ₱1,234.18 + ₱50.00 service = ₱1,284.18\nPalT Santos  ₱1,234.19 + ₱50.00 service = ₱1,284.19\n\nTotal ₱25,681.89\nMade with Salo","shares":[["PalA Santos",128399],["PalB Santos",128401],["PalC Santos",128402],["PalD Santos",128403],["PalE Santos",128404],["PalF Santos",128405],["PalG Santos",128406],["PalH Santos",128407],["PalI Santos",128408],["PalJ Santos",128409],["PalK Santos",128410],["PalL Santos",128411],["PalM Santos",128412],["PalN Santos",128413],["PalO Santos",128414],["PalP Santos",128415],["PalQ Santos",128416],["PalR Santos",128417],["PalS Santos",128418],["PalT Santos",128419]],"total":2568189},
  PAIDSOFAR2: {"text":"Agave · Thu, Dec 17\n\nAna  ₱538.72 so far\nLiza  ₱538.70 so far\nJD  ₱538.72 so far\n\nService charge not entered yet, so these are food only.\n\nTotal not final: service charge not entered\n\nOrders\nRound 1\n  Ana: Sisig ×1\n  Liza: Pancit ×1\n  JD: Tea ×1\n\nServed\n  0 of 3 plates served\n  Not served: Sisig ×1, Pancit ×1, Tea ×1\n\nReceipt\n  Receipt total not entered\n\nPayments\n  Ana paid ₱0.00 · ₱538.72 left\n  Liza paid ₱538.70 · paid so far\n  JD paid ₱0.00 · ₱538.72 left\n\nMade with Salo","shares":[["Ana",53872],["Liza",53870],["JD",53872]],"total":161614},
  RECEIPTDIFF: {"text":"Agave · Thu, Dec 17\n\nAna  ₱538.72 + ₱48.10 service = ₱586.82\nLiza  ₱538.70 + ₱48.09 service = ₱586.79\nJD  ₱538.72 + ₱48.10 service = ₱586.82\n\nTotal ₱1,760.43\n\nOrders\nRound 1\n  Ana: Sisig ×1\n  Liza: Pancit ×1\n  JD: Tea ×1\n\nServed\n  0 of 3 plates served\n  Not served: Sisig ×1, Pancit ×1, Tea ×1\n\nReceipt\n  Receipt total ₱2,000.00 · ₱239.57 more than Salo's total\n\nPayments\n  None recorded\n\nMade with Salo","shares":[["Ana",58682],["Liza",58679],["JD",58682]],"total":176043},
  WHOPAID: {"text":"Agave · Thu, Dec 17\n\nAna  ₱538.72 + ₱48.10 service = ₱586.82\nLiza  ₱538.70 + ₱48.09 service = ₱586.79\nJD  ₱538.72 + ₱48.10 service = ₱586.82\n\nTotal ₱1,760.43\n\nOrders\nRound 1\n  Ana: Sisig ×1\n  Liza: Pancit ×1\n  JD: Tea ×1\n\nServed\n  0 of 3 plates served\n  Not served: Sisig ×1, Pancit ×1, Tea ×1\n\nReceipt\n  Receipt total not entered\n\nPayments\n  Ana paid ₱0.00 · ₱586.82 left\n  Liza paid ₱586.79 · paid\n  JD paid ₱0.00 · ₱586.82 left\n  JD ₱100.00 needs fixing\n\nMade with Salo","shares":[["Ana",58682],["Liza",58679],["JD",58682]],"total":176043},
  TRICKYPAID: {"text":"Agave · Thu, Dec 17\n\nAna  ₱100.00\nPaid Pia  ₱101.00\nBea · Cruz  ₱102.00\nAna = 2  ₱103.00\nRex: 500  ₱104.00\nJo 2 🎉  ₱105.00\nMia (vip)  ₱106.00\nKim · paid  ₱107.00\nLiza  ₱108.00\nLiza (2)  ₱109.00\n\nTotal ₱1,045.00\n\nOrders\nRound 1\n  Ana: Dish 0 ×1\n  Paid Pia: Dish 1 ×1\n  Bea · Cruz: Dish 2 ×1\n  Ana = 2: Dish 3 ×1\n  Rex: 500: Dish 4 ×1\n  Jo 2 🎉: Dish 5 ×1\n  Mia (vip): Dish 6 ×1\n  Kim · paid: Dish 7 ×1\n  Liza: Dish 8 ×1\n  Liza (2): Dish 9 ×1\n\nServed\n  0 of 10 plates served\n  Not served: Dish 0 ×1, Dish 1 ×1, Dish 2 ×1, Dish 3 ×1, Dish 4 ×1, Dish 5 ×1, Dish 6 ×1, Dish 7 ×1, Dish 8 ×1, Dish 9 ×1\n\nReceipt\n  Receipt total not entered\n\nPayments\n  Ana paid ₱0.00 · ₱100.00 left\n  Paid Pia paid ₱10.00 · ₱91.00 left\n  Bea · Cruz paid ₱20.00 · ₱82.00 left\n  Ana = 2 paid ₱30.00 · ₱73.00 left\n  Rex: 500 paid ₱40.00 · ₱64.00 left\n  Jo 2 🎉 paid ₱50.00 · ₱55.00 left\n  Mia (vip) paid ₱60.00 · ₱46.00 left\n  Kim · paid paid ₱70.00 · ₱37.00 left\n  Liza paid ₱80.00 · ₱28.00 left\n  Liza (2) paid ₱90.00 · ₱19.00 left\n\nMade with Salo","shares":[["Ana",10000],["Paid Pia",10100],["Bea · Cruz",10200],["Ana = 2",10300],["Rex: 500",10400],["Jo 2 🎉",10500],["Mia (vip)",10600],["Kim · paid",10700],["Liza",10800],["Liza (2)",10900]],"total":104500},
};

const lines = (...l: string[]) => l.join("\n");
/** What a chat app may do: double spaces and indents collapsed. */
const collapse = (t: string) => t.split("\n").map((l) => l.trim().replace(/ +/g, " ")).join("\n");

// ---------------------------------------------------------------- seed
type User = typeof s.users.$inferSelect;
let db: Db;
let admin: User;
let gcash: string;
let seq = 0;

const signIn = (u: User | null, over: Record<string, unknown> = {}) => {
  h.user = u ? { id: u.id, name: u.name, email: u.email, role: u.role, isActive: u.isActive, ...over } : null;
};
const addUser = (name: string, extra: Partial<typeof s.users.$inferInsert> = {}) =>
  db.insert(s.users).values({ email: `u${++seq}@e2e.test`, name, ...extra }).returning().get();
const setUser = (u: User, values: Partial<typeof s.users.$inferInsert>) => db.update(s.users).set(values).where(eq(s.users.id, u.id)).run();
const guest = (name: string) => {
  const g = addUser(name, { isGuest: true });
  setUser(g, { email: placeholderEmail(g.id) });
  return g;
};
const giveAlias = (u: User, alias: string) => db.insert(s.userAlias).values({ userId: u.id, alias, aliasKey: alias.toLowerCase() }).run();

beforeEach(() => {
  seq = 0;
  db = createTestDbWithMethod();
  h.db = db;
  gcash = db.select().from(s.paymentMethods).get()!.id;
  admin = db.insert(s.users).values({ email: "admin@e2e.test", name: "Ana", role: "ADMIN" }).returning().get();
  signIn(admin);
});

const aliasRows = () => db.select().from(s.userAlias).all();
const aliasesOf = (u: User) => aliasRows().filter((a) => a.userId === u.id).map((a) => a.alias).sort();
const audits = () => db.select().from(s.auditLogs).all();
const bills = () => db.select().from(s.bills).all();
const statements = () => db.select().from(s.statements).all();
const snapshot = () => ({ aliases: aliasRows(), audits: audits(), bills: bills(), statements: statements(), users: db.select().from(s.users).all(), mails: db.select().from(s.emailLogs).all() });

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
const save = (userId: string, aliases: string) => within("setAliasesAction", members.setAliasesAction({}, form({ userId, aliases })));
const remember = (pairs: unknown) => within("rememberNicknamesAction", members.rememberNicknamesAction(pairs as { userId: string; alias: string }[]));
/** Runs a call that may redirect or 404 and says which. */
const outcome = async (work: () => Promise<unknown>) => {
  try {
    await within("call", work());
    return "returned";
  } catch (e) {
    return (e as Error).message.split(":")[0];
  }
};

// ---------------------------------------------------------------- the paste, as the panel and builder do it
/** The props the real New ambag page hands the builder. */
async function pageProps(): Promise<{ people: Participant[]; existing: ExistingAmbag[] }> {
  const tree = await within("new ambag page", newAmbagPage());
  const find = (node: unknown): Record<string, unknown> | null => {
    if (Array.isArray(node)) return node.map(find).find(Boolean) ?? null;
    if (!isValidElement(node)) return null;
    if (node.type === BillBuilder) return node.props as Record<string, unknown>;
    return find((node.props as { children?: unknown }).children);
  };
  return find(tree) as unknown as { people: Participant[]; existing: ExistingAmbag[] };
}

interface PasteOptions {
  amounts?: AmountsMode | null;
  /** Override a row's answer. By default a match or a suggestion is accepted and anyone else becomes a guest. */
  choose?: (name: string, row: number) => Choice | undefined;
}

async function review(text: string, options: PasteOptions = {}) {
  const read = readBill(text);
  if (!read.ok) return { read, bill: null as never, choices: [] as Choice[], matches: [], checks: null as never, props: null as never };
  const props = await pageProps();
  const matches = matchNames(read.bill.people, props.people, admin.id);
  const choices: Choice[] = read.bill.people.map((p, i) => {
    const forced = options.choose?.(p.name, i);
    if (forced !== undefined) return forced;
    const m = matches[i];
    return m.kind === "none" ? { kind: "guest" } : { kind: "person", id: m.id };
  });
  const checks = checkImport({ bill: read.bill, choices, amounts: options.amounts ?? null, currentUserId: admin.id, existing: props.existing });
  return { read, bill: read.bill, choices, matches, checks, props };
}

/** "Fill in the ambag": guests are made, the builder's fields filled. */
async function fillIn(text: string, options: PasteOptions = {}) {
  const r = await review(text, options);
  if (!r.read.ok) throw new Error(`not read: ${r.read.message}`);
  if (r.checks.blockers.length) throw new Error(`blocked: ${r.checks.blockers.map((b) => b.message).join(" | ")}`);
  const ids: (string | null)[] = [];
  for (const [row, choice] of r.choices.entries()) {
    if (choice?.kind !== "guest") {
      ids.push(choice?.kind === "person" ? choice.id : null);
      continue;
    }
    const made = await within("addGuestInlineAction", ambagActions.addGuestInlineAction({}, form({ name: r.bill.people[row].name })));
    if (!made.guest) throw new Error(`guest "${r.bill.people[row].name}": ${made.error}`);
    ids.push(made.guest.id);
  }
  const fill = fillBuilder({ bill: r.bill, ids, amounts: options.amounts ?? "full", currentUserId: admin.id });
  return { ...r, ids, fill };
}

type Filled = Awaited<ReturnType<typeof fillIn>>;

function draftOf(filled: Pick<Filled, "fill">, typed: { amounts?: Record<string, string>; total?: string; prices?: string } = {}) {
  const { fill } = filled;
  const rows = { ...fill.rows, ...typed.amounts };
  const people = listParticipants(db)
    .filter((p) => p.id in rows)
    .map((p) => ({ id: p.id, name: p.name, shares: "1", percent: "", amount: rows[p.id] }));
  return fill.method === "ITEMS"
    ? buildItemsSplitInput({ people, items: fill.items.map((item, i) => ({ id: `item-${i}`, ...item, priceText: typed.prices ?? item.priceText })), extras: [], receiptText: typed.total ?? fill.totalText })
    : buildSplitInput({ method: "EXACT", totalText: typed.total ?? fill.totalText, people, blankIsMissing: true });
}

const nameOf = (id: string) => db.select().from(s.users).where(eq(s.users.id, id)).get()!.name!;

async function create(split: unknown, over: Record<string, string> = {}) {
  const billId = over.billId ?? `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`;
  const f = form({ billId, title: "Pasted", note: "", dueDate: "2027-12-31", methods: JSON.stringify([gcash]), split: typeof split === "string" ? split : JSON.stringify(split), ...over });
  try {
    const state = await within("createBillAction", ambagActions.createBillAction({}, f));
    return { billId, error: state.error ?? "no redirect", went: null as string | null };
  } catch (e) {
    const message = (e as Error).message;
    if (!message.startsWith("REDIRECT:/admin/")) return { billId, error: message, went: null };
    return { billId, error: null, went: message.slice(9) };
  }
}

/** Who was billed what, by name, in centavos. */
const billed = (billId: string) =>
  Object.fromEntries(statements().filter((x) => x.billId === billId).map((x) => [nameOf(x.userId), x.amountMinor]));

async function issue(filled: Filled, typed: Parameters<typeof draftOf>[1] = {}) {
  const draft = draftOf(filled, typed);
  if (!("input" in draft)) return { waiting: draft.waiting, billId: null, billed: null, error: null };
  const made = await create(draft.input, { title: filled.fill.title ?? "Pasted" });
  return { waiting: null, billId: made.billId, billed: made.error ? null : billed(made.billId), error: made.error };
}

/** The money rule: either exactly these amounts are billed, or it can't be issued as it stands. */
async function exactOrHeld(text: string, expected: Record<string, number>, options: PasteOptions = {}) {
  const r = await review(text, options);
  if (!r.read.ok || r.checks.blockers.length) return "held: not fillable";
  const filled = await fillIn(text, options);
  if (filled.fill.openPoints.length) return "held: review tick";
  const made = await issue(filled);
  if (!made.billed) return `held: ${made.waiting ?? made.error}`;
  expect(made.billed).toEqual(expected);
  return "exact";
}

/** Friends' shares (everyone but the admin "Ana"). */
const friends = (shares: [string, number][]) => Object.fromEntries(shares.filter(([n]) => n !== "Ana").map(([n, v]) => [n.replace(/ \(left\)$/, ""), v]));

const seedThree = () => ({ liza: addUser("Liza"), jd: addUser("JD") });

// ================================================================ nicknames: who may
const ADMIN_ACTIONS: [string, (u: User) => Promise<unknown>][] = [
  ["setAliasesAction", (u) => members.setAliasesAction({}, form({ userId: u.id, aliases: "Lisa" }))],
  ["rememberNicknamesAction", (u) => members.rememberNicknamesAction([{ userId: u.id, alias: "Lisa" }])],
];

describe.each(ADMIN_ACTIONS)("AUTH %s", (name, call) => {
  it(`AUTH-01 ${name} signed out is sent to sign-in and writes nothing`, async () => {
    const liza = addUser("Liza Ramos");
    const before = snapshot();
    signIn(null);
    expect(await outcome(() => call(liza))).toBe("REDIRECT");
    expect(snapshot()).toEqual(before);
  });
  it(`AUTH-02 ${name} deactivated admin is sent to sign-in and writes nothing`, async () => {
    const liza = addUser("Liza Ramos");
    const old = addUser("Old Admin", { role: "ADMIN", isActive: false });
    const before = snapshot();
    signIn(old);
    expect(await outcome(() => call(liza))).toBe("REDIRECT");
    expect(snapshot()).toEqual(before);
  });
  it(`AUTH-03 ${name} member gets not found, even for their own row`, async () => {
    const liza = addUser("Liza Ramos");
    const before = snapshot();
    signIn(liza);
    expect(await outcome(() => call(liza))).toBe("NOT_FOUND");
    expect(snapshot()).toEqual(before);
  });
  it(`AUTH-04 ${name} a session that says admin while the database says member writes nothing`, async () => {
    const liza = addUser("Liza Ramos");
    const jd = addUser("JD Cruz");
    const before = snapshot();
    signIn(jd, { role: "ADMIN", isActive: true });
    await outcome(() => call(liza));
    expect(snapshot()).toEqual(before);
  });
  it(`AUTH-05 ${name} a guest gets nowhere`, async () => {
    const liza = addUser("Liza Ramos");
    const g = guest("Gus");
    const before = snapshot();
    signIn(g);
    expect(await outcome(() => call(liza))).not.toBe("returned");
    expect(snapshot()).toEqual(before);
  });
});

// ================================================================ nicknames: Members
describe("setAliasesAction", () => {
  it("SA-01 saves a trimmed list; audit is on the person and holds a count, no text", async () => {
    const liza = addUser("Liza Ramos");
    const before = audits().length;
    expect((await save(liza.id, "  Lisa ,Liz   Ramos  ")).error).toBeUndefined();
    expect(aliasesOf(liza)).toEqual(["Lisa", "Liz Ramos"]);
    const added = audits().slice(before);
    expect(added).toHaveLength(1);
    expect(added[0].entityId).toBe(liza.id);
    expect(JSON.stringify(added[0])).not.toMatch(/lisa|liz/i);
  });
  it("SA-02 replaces the list; an empty box clears it", async () => {
    const liza = addUser("Liza Ramos");
    await save(liza.id, "Lisa, Liz");
    await save(liza.id, "Liz, Zaza");
    expect(aliasesOf(liza)).toEqual(["Liz", "Zaza"]);
    expect((await save(liza.id, "")).error).toBeUndefined();
    expect(aliasesOf(liza)).toEqual([]);
  });
  it("SA-03 another person's nickname in any case, accent or spacing is refused, naming the owner; nothing changes", async () => {
    const liza = addUser("Liza Ramos");
    const jd = addUser("JD Cruz");
    await save(liza.id, "Lisa Ann");
    await save(jd.id, "Jay");
    for (const v of ["Lisa Ann", "LISA ANN", "Lísa   Ánn"]) {
      const r = await save(jd.id, `Jay, New, ${v}`);
      expect(r.error, v).toContain("Liza Ramos");
      expect(aliasesOf(jd)).toEqual(["Jay"]);
    }
  });
  it("SA-04 another active person's name is refused, naming them", async () => {
    addUser("Liza Ramos");
    const g = guest("Zoë Cruz");
    const jd = addUser("JD Cruz");
    expect((await save(jd.id, "liza  ramos")).error).toContain("Liza Ramos");
    expect((await save(jd.id, "ZOE CRUZ")).error).toContain("Zoë Cruz");
    expect((await save(g.id, "Ana")).error).toContain("Ana");
    expect(aliasRows()).toEqual([]);
  });
  it("SA-05 a deactivated person's nickname is still theirs", async () => {
    const liza = addUser("Liza Ramos");
    const jd = addUser("JD Cruz");
    await save(liza.id, "Lisa");
    setUser(liza, { isActive: false });
    expect((await save(jd.id, "Lisa")).error).toContain("Liza Ramos");
    expect(aliasesOf(jd)).toEqual([]);
  });
  it("SA-06 guests and deactivated people can have nicknames", async () => {
    const g = guest("Gus Tan");
    const d = addUser("Dee Uy", { isActive: false });
    expect((await save(g.id, "Gussy")).error).toBeUndefined();
    expect((await save(d.id, "Didi")).error).toBeUndefined();
    expect(aliasRows()).toHaveLength(2);
  });
  it("SA-07 up to 10 each; the 11th is refused and nothing changes", async () => {
    const liza = addUser("Liza Ramos");
    const ten = Array.from({ length: 10 }, (_, i) => `Nick ${i}`);
    expect((await save(liza.id, ten.join(","))).error).toBeUndefined();
    expect(aliasesOf(liza)).toHaveLength(10);
    expect((await save(liza.id, [...ten, "Extra"].join(","))).error).toBeTruthy();
    expect(aliasesOf(liza)).toEqual([...ten].sort());
  });
  it("SA-08 80 characters fit; 81 are refused and nothing changes", async () => {
    const liza = addUser("Liza Ramos");
    expect((await save(liza.id, "n".repeat(80))).error).toBeUndefined();
    expect((await save(liza.id, "ok, " + "m".repeat(81))).error).toBeTruthy();
    expect(aliasesOf(liza)).toEqual(["n".repeat(80)]);
  });
  it("SA-09 blanks and repeats are not stored twice", async () => {
    const liza = addUser("Liza Ramos");
    expect((await save(liza.id, ",Lisa,, lisa ,LÍSA,  ,")).error).toBeUndefined();
    expect(aliasRows()).toHaveLength(1);
  });
  it("SA-10 unknown, blank, huge and injected ids are refused without a throw or a write", async () => {
    addUser("Liza Ramos");
    const before = snapshot();
    for (const id of ["nope", "", "x".repeat(100_000), "' OR 1=1 --", "__proto__"]) expect((await save(id, "Lisa")).error, id.slice(0, 20)).toBeTruthy();
    expect((await within("no userId", members.setAliasesAction({}, form({ aliases: "Lisa" })))).error).toBeTruthy();
    expect(snapshot()).toEqual(before);
  });
  it("SA-11 a huge list is refused and writes nothing", async () => {
    const liza = addUser("Liza Ramos");
    expect((await save(liza.id, "a,".repeat(5) + Array.from({ length: 20_000 }, (_, i) => `n${i}`).join(","))).error).toBeTruthy();
    expect(aliasRows()).toEqual([]);
  });
  it("SA-12 invisible and right-to-left characters can't sneak past a clash, and aren't stored", async () => {
    const liza = addUser("Liza Ramos");
    const jd = addUser("JD Cruz");
    await save(liza.id, "Lisa");
    for (const v of ["Li\u200Bsa", "\u202ELisa\u202C", "Lisa\uFEFF", "Li\u2060sa", "Li\u00ADsa", "Liza\u00A0Ramos", "Liza Ram\u200Bos"]) {
      expect((await save(jd.id, v)).error, JSON.stringify(v)).toBeTruthy();
    }
    expect(aliasesOf(jd)).toEqual([]);
    expect((await save(jd.id, "\u200B, \u2060\u202E")).error).toBeUndefined();
    expect(aliasesOf(jd)).toEqual([]);
    await save(jd.id, "J\u202Eay\u200B");
    expect(aliasesOf(jd)).toEqual(["Jay"]);
  });
  it("SA-13 two admins saving the same nickname for two people at once: exactly one wins", async () => {
    const liza = addUser("Liza Ramos");
    const jd = addUser("JD Cruz");
    const [a, b] = await Promise.all([save(liza.id, "Lee"), save(jd.id, "LEE")]);
    expect([a.error, b.error].filter(Boolean)).toHaveLength(1);
    expect(aliasRows()).toHaveLength(1);
  });
  it("SA-14 a double press leaves one copy", async () => {
    const liza = addUser("Liza Ramos");
    const [a, b] = await Promise.all([save(liza.id, "Lisa"), save(liza.id, "Lisa")]);
    expect([a.error, b.error]).toEqual([undefined, undefined]);
    expect(aliasesOf(liza)).toEqual(["Lisa"]);
  });
  it("SA-15 erasing a person wipes their nicknames, frees them, and no new ones can be given", async () => {
    const liza = addUser("Liza Ramos");
    const jd = addUser("JD Cruz");
    await save(liza.id, "Lisa, Zaza");
    await within("deactivate", members.setActiveAction({}, form({ userId: liza.id, active: "false" })));
    const erased = await within("erase", members.erasePersonAction({}, form({ userId: liza.id })));
    expect(erased.error).toBeUndefined();
    expect(aliasesOf(liza)).toEqual([]);
    expect(JSON.stringify(audits())).not.toMatch(/lisa|zaza/i);
    expect((await save(liza.id, "Back")).error).toBeTruthy();
    expect(aliasesOf(liza)).toEqual([]);
    expect((await save(jd.id, "Lisa")).error).toBeUndefined();
  });
});

describe("rememberNicknamesAction", () => {
  it("RN-01 adds to what is there, one answer per pair in order; audit holds no text", async () => {
    const liza = addUser("Liza Ramos");
    const jd = addUser("JD Cruz");
    await save(liza.id, "Zaza");
    const before = audits().length;
    const r = await remember([{ userId: liza.id, alias: "Lisa" }, { userId: jd.id, alias: "Jay" }]);
    expect(r.error).toBeUndefined();
    expect(r.results.map((x) => [x.userId, x.ok])).toEqual([[liza.id, true], [jd.id, true]]);
    expect(aliasesOf(liza)).toEqual(["Lisa", "Zaza"]);
    expect(JSON.stringify(audits().slice(before))).not.toMatch(/lisa|jay|zaza/i);
    expect(audits().slice(before).map((a) => a.entityId).sort()).toEqual([liza.id, jd.id].sort());
  });
  it("RN-02 a retry is harmless", async () => {
    const liza = addUser("Liza Ramos");
    await remember([{ userId: liza.id, alias: "Lisa" }]);
    const again = await remember([{ userId: liza.id, alias: "lisa" }]);
    expect(again.results[0].ok).toBe(true);
    expect(aliasesOf(liza)).toEqual(["Lisa"]);
  });
  it("RN-03 a clash with a nickname or a name skips that one, names the owner, keeps the rest", async () => {
    const liza = addUser("Liza Ramos");
    const jd = addUser("JD Cruz");
    await save(liza.id, "Lisa");
    const r = await remember([{ userId: jd.id, alias: "lisa" }, { userId: jd.id, alias: "Liza Ramos" }, { userId: jd.id, alias: "Jay" }]);
    expect(r.results.map((x) => x.ok)).toEqual([false, false, true]);
    expect(r.results[0].message).toContain("it belongs to Liza Ramos");
    expect(r.results[1].message).toContain("it belongs to Liza Ramos");
    expect(aliasesOf(jd)).toEqual(["Jay"]);
  });
  it("RN-04 at the limit of 10 the next is skipped and said", async () => {
    const liza = addUser("Liza Ramos");
    await save(liza.id, Array.from({ length: 9 }, (_, i) => `n${i}`).join(","));
    const r = await remember([{ userId: liza.id, alias: "tenth" }, { userId: liza.id, alias: "eleventh" }]);
    expect(r.results.map((x) => x.ok)).toEqual([true, false]);
    expect(r.results[1].message).toBeTruthy();
    expect(aliasesOf(liza)).toHaveLength(10);
  });
  it("RN-05 tampered shapes are answered, not thrown, and write nothing", async () => {
    const liza = addUser("Liza Ramos");
    const before = snapshot();
    const shapes: unknown[] = [null, undefined, "Lisa", 7, {}, [null], [["x"]], [{ userId: liza.id }], [{ alias: "Lisa" }], [{ userId: 1, alias: "Lisa" }], [{ userId: liza.id, alias: 5 }], [{ userId: liza.id, alias: ["a"] }], [{ userId: "", alias: "Lisa" }], Array.from({ length: 51 }, (_, i) => ({ userId: liza.id, alias: `n${i}` }))];
    for (const shape of shapes) {
      const r = await remember(shape);
      expect(r.error, JSON.stringify(shape)?.slice(0, 60)).toBeTruthy();
    }
    expect(snapshot()).toEqual(before);
  });
  it("RN-06 unknown ids, 'Host', blank, over-long and erased people are skipped with a line", async () => {
    const liza = addUser("Liza Ramos");
    const gone = addUser("Former member", { isActive: false, erasedAt: new Date() } as never);
    const r = await remember([{ userId: "nope", alias: "Lisa" }, { userId: liza.id, alias: "Host" }, { userId: liza.id, alias: " host " }, { userId: liza.id, alias: "\u200B" }, { userId: liza.id, alias: "x".repeat(81) }, { userId: gone.id, alias: "Lisa" }]);
    expect(r.results.filter((x) => !x.ok).length).toBeGreaterThanOrEqual(5);
    expect(aliasesOf(liza)).toEqual([]);
    expect(aliasRows().filter((a) => a.userId === "nope")).toEqual([]);
  });
  it("RN-07 the same nickname for two people, at once or in one batch: exactly one wins", async () => {
    const liza = addUser("Liza Ramos");
    const jd = addUser("JD Cruz");
    const [a, b] = await Promise.all([remember([{ userId: liza.id, alias: "Lee" }]), remember([{ userId: jd.id, alias: "lee" }])]);
    expect([a.results[0].ok, b.results[0].ok].filter(Boolean)).toHaveLength(1);
    const c = await remember([{ userId: liza.id, alias: "Kit" }, { userId: jd.id, alias: "KIT" }]);
    expect(c.results.map((x) => x.ok)).toEqual([true, false]);
    expect(aliasRows()).toHaveLength(2);
  });
  it("RN-08 invisible characters can't dodge a clash", async () => {
    const liza = addUser("Liza Ramos");
    const jd = addUser("JD Cruz");
    await save(liza.id, "Lisa");
    const r = await remember([{ userId: jd.id, alias: "Li\u200Bsa" }, { userId: jd.id, alias: "\u202ELiza Ramos" }]);
    expect(r.results.map((x) => x.ok)).toEqual([false, false]);
    expect(aliasesOf(jd)).toEqual([]);
  });
  it("RN-09 the panel never offers Host, a (2) or (left) name, a repeated name or a left-out row", async () => {
    const liza = addUser("Liza Ramos");
    const bill = (names: string[]) => {
      const read = readBill(lines("Agave · Thu, Dec 17", "", ...names.map((n) => `${n}  ₱100.00`), "", `Total ₱${names.length * 100}.00`, "Made with Salo"));
      if (!read.ok) throw new Error(read.message);
      return read.bill.people;
    };
    const people = listParticipants(db);
    const person: Choice = { kind: "person", id: liza.id };
    expect(nicknameFor(bill(["Host"]), 0, person, people)).toBeNull();
    expect(nicknameFor(bill(["Lisa (2)"]), 0, person, people)).toBeNull();
    expect(nicknameFor(bill(["Lisa (left)"]), 0, person, people)).toBeNull();
    expect(nicknameFor(bill(["Lisa", "lisa"]), 0, person, people)).toBeNull();
    expect(nicknameFor(bill(["Lisa"]), 0, { kind: "skip" }, people)).toBeNull();
    expect(nicknameFor(bill(["Lisa"]), 0, person, people)).toBe(liza.id);
  });
});

// ================================================================ page data and privacy
const html = (element: unknown) => renderToStaticMarkup(createElement("div", null, element as ReactElement));

describe("page data", () => {
  it("PD-01 listParticipants carries nicknames for active people only", () => {
    const liza = addUser("Liza Ramos");
    const d = addUser("Dee", { isActive: false });
    giveAlias(liza, "Lisa");
    giveAlias(d, "Didi");
    const list = listParticipants(db);
    expect(list.find((p) => p.id === liza.id)?.aliases).toEqual(["Lisa"]);
    expect(list.find((p) => p.id === admin.id)?.aliases).toEqual([]);
    expect(list.some((p) => p.id === d.id)).toBe(false);
  });
  it("PD-02 New ambag gives the admin the nicknames and the ambags that aren't cancelled", async () => {
    const liza = addUser("Liza Ramos");
    giveAlias(liza, "Lisa");
    const kept = await create({ v: 1, totalMinor: 20000, method: "EXACT", entries: [{ userId: liza.id, amountMinor: 20000 }] }, { title: "Kept" });
    const dropped = await create({ v: 1, totalMinor: 30000, method: "EXACT", entries: [{ userId: liza.id, amountMinor: 30000 }] }, { title: "Dropped" });
    expect(cancelBill(db, { billId: dropped.billId, actorId: admin.id, reason: "wrong one" }).ok).toBe(true);
    const props = await pageProps();
    expect(props.people.find((p) => p.id === liza.id)?.aliases).toEqual(["Lisa"]);
    expect(props.existing).toHaveLength(1);
    expect(props.existing[0]).toMatchObject({ id: kept.billId, title: "Kept", totalMinor: 20000, amounts: [20000] });
  });
  it("PD-03 New ambag and Members are closed to members, guests and the signed out", async () => {
    const liza = addUser("Liza Ramos");
    for (const page of [newAmbagPage, membersPage]) {
      signIn(liza);
      expect(await outcome(page)).toBe("NOT_FOUND");
      signIn(null);
      expect(await outcome(page)).toBe("REDIRECT");
      signIn(guest("Gus"));
      expect(await outcome(page)).not.toBe("returned");
    }
  });
  it("PD-04 no nickname, and no ambag they aren't in, reaches a member or a private link", async () => {
    const liza = addUser("Liza Ramos");
    const jd = addUser("JD Cruz");
    const g = guest("Gus Tan");
    for (const [u, nick] of [[liza, "ZqxLizaNick"], [jd, "ZqxJdNick"], [g, "ZqxGusNick"]] as const) giveAlias(u, nick);
    await create({ v: 1, totalMinor: 30000, method: "EXACT", entries: [{ userId: liza.id, amountMinor: 20000 }, { userId: g.id, amountMinor: 10000 }] }, { title: "Shared dinner" });
    await create({ v: 1, totalMinor: 7777, method: "EXACT", entries: [{ userId: jd.id, amountMinor: 7777 }] }, { title: "ZqxSecretAmbag" });
    const mine = statements().find((x) => x.userId === liza.id)!;
    const theirs = statements().find((x) => x.userId === g.id)!;
    signIn(liza);
    const seen = [
      html(await within("dashboard", dashboardPage())),
      html(await within("statements", statementsPage())),
      html(await within("statement", statementPage({ params: Promise.resolve({ id: mine.id }) } as never))),
      html(await within("pay", payPage({ params: Promise.resolve({ statementId: mine.id }) } as never))),
      html(await within("payments", paymentsPage({ searchParams: Promise.resolve({}) } as never))),
      html(await within("settings", settingsPage())),
    ];
    signIn(null);
    seen.push(html(await within("share", sharePage({ params: Promise.resolve({ token: shareToken(theirs) }), searchParams: Promise.resolve({}) } as never))));
    expect(seen.at(-1)).toContain("Shared dinner");
    for (const page of seen) expect(page).not.toMatch(/Zqx/);
  });
});

// ================================================================ money: Salo
describe("Salo text to issued amounts", () => {
  const FINISHED = ["PLAIN", "NOSERVICE", "LABELS", "UNRECORDED", "RECEIPTDIFF"];
  describe.each(FINISHED)("%s", (key) => {
    it.each([["as copied", (t: string) => t], ["spaces collapsed", collapse], ["CRLF", (t: string) => t.replace(/\n/g, "\r\n")]] as const)(`SL-01 ${key} %s bills exactly the amounts in it`, async (_, shape) => {
      seedThree();
      const fixture = SALO[key];
      const filled = await fillIn(shape(fixture.text));
      expect(filled.fill.openPoints).toEqual([]);
      expect(filled.fill.title).toBe("Agave · Dec 17");
      const made = await issue(filled);
      expect(made.waiting).toBeNull();
      expect(made.error).toBeNull();
      expect(made.billed).toEqual(friends(fixture.shares!));
      expect(bills()[0].totalMinor).toBe(fixture.total);
      expect(db.select().from(s.payments).all()).toEqual([]);
      expect(db.select().from(s.users).all()).toHaveLength(3);
    });
  });
  it("SL-02 a receipt that differs is shown and blocks nothing", () => {
    const read = readBill(SALO.RECEIPTDIFF.text);
    expect(read.ok && read.bill.receiptNotes.join(" ")).toContain("239.57 more than Salo's total");
  });
  it("SL-03 free-text adjustment labels with ₱, =, digits, '·' and 'Total' add no people and no charge", async () => {
    const read = readBill(SALO.LABELS.text);
    expect(read.ok && read.bill.people.map((p) => p.name)).toEqual(["Ana", "Liza", "JD"]);
    expect(read.ok && read.bill.totalMinor).toBe(170270);
  });
  it.each([["as copied", (t: string) => t], ["spaces collapsed", collapse]] as const)("SL-04 tricky names and title %s: every person, every amount", async (_, shape) => {
    const fixture = SALO.TRICKY;
    const read = readBill(shape(fixture.text));
    if (!read.ok) throw new Error(read.message);
    expect(read.bill.people.map((p) => [p.name, p.amountMinor])).toEqual(fixture.shares);
    expect(read.bill.totalMinor).toBe(fixture.total);
    const filled = await fillIn(shape(fixture.text), { choose: (_n, row) => (row === 9 ? { kind: "person", id: admin.id } : { kind: "guest" }) });
    const made = await issue(filled);
    expect(made.error).toBeNull();
    expect(Object.values(made.billed!).sort()).toEqual(fixture.shares!.filter((_x, i) => i !== 9).map((x) => x[1]).sort());
  });
  it("SL-05 a name starting with ₱ is billed right or held", async () => {
    await exactOrHeld(SALO.PESONAME.text, friends(SALO.PESONAME.shares!));
  });
  it.each([["as copied", (t: string) => t], ["spaces collapsed", collapse]] as const)("SL-06 people named like labels (Total, Tip, VAT...) %s are billed right or held", async (_, shape) => {
    await exactOrHeld(shape(SALO.WORDNAMES.text), friends(SALO.WORDNAMES.shares!));
  });
  it("SL-07 someone who left is matched by name and billed", async () => {
    seedThree();
    addUser("Gio");
    const made = await issue(await fillIn(SALO.LEFT.text));
    expect(made.billed).toEqual(friends(SALO.LEFT.shares!));
  });
  it("SL-08 twenty people with four-figure amounts", async () => {
    const made = await issue(await fillIn(SALO.BIG.text));
    expect(made.billed).toEqual(friends(SALO.BIG.shares!));
    expect(bills()[0].totalMinor).toBe(SALO.BIG.total);
  });
  it("SL-09 a chat preamble and a pay-me line with a GCash number change no amount", async () => {
    seedThree();
    const text = lines("Here's the bill guys!", "", SALO.PLAIN.text, "", "Send to GCash 0917 123 4567 by Dec 20 please", "GCash: 09171234567");
    expect(await exactOrHeld(text, friends(SALO.PLAIN.shares!))).toBe("exact");
  });
  it("SL-10 without its last line ('Made with Salo') a finished text is still right", async () => {
    seedThree();
    expect(await exactOrHeld(SALO.PLAIN.text.replace("\nMade with Salo", ""), friends(SALO.PLAIN.shares!))).toBe("exact");
    expect(await exactOrHeld(SALO.LABELS.text.replace("\nMade with Salo", ""), friends(SALO.LABELS.shares!))).not.toContain("never");
  });

  const UNFINISHED = ["PAIDSOFAR", "PAIDSOFAR2", "NOPRICES", "ONEUNPRICED", "SHARED", "NOSVC", "UNSPLIT", "UNASSIGNEDADJ", "FLAGGEDADJ", "PENDING"];
  describe.each(UNFINISHED)("%s", (key) => {
    it.each([["as copied", (t: string) => t], ["spaces collapsed", collapse]] as const)(`SL-11 ${key} %s is flagged, total blank, can't be issued as is`, async (_, shape) => {
      seedThree();
      const amounts: AmountsMode = "full";
      const filled = await fillIn(shape(SALO[key].text), { amounts });
      expect(filled.fill.openPoints.length).toBeGreaterThan(0);
      expect(filled.fill.totalText).toBe("");
      const draft = draftOf(filled);
      expect("waiting" in draft).toBe(true);
      expect(filled.bill.people.map((p) => p.matchName)).toEqual(["Ana", "Liza", "JD"]);
      for (const p of filled.bill.people) expect(p.amountMinor === null || p.amountMinor > 0).toBe(true);
      expect(bills()).toEqual([]);
    });
  });
  it("SL-12 'no prices yet' is blank, never ₱0, even once a total is typed", async () => {
    const { liza } = seedThree();
    const filled = await fillIn(SALO.ONEUNPRICED.text);
    expect(filled.fill.rows[liza.id]).toBe("");
    const made = await issue(filled, { total: "1077.44" });
    expect(made.waiting).toBe("Enter the amount for Liza.");
    expect(bills()).toEqual([]);
    const typedZero = await issue(filled, { total: "1077.44", amounts: { [liza.id]: "0" } });
    expect(typedZero.error).toBeNull();
    expect(typedZero.billed).toEqual({ JD: 53872 });
  });
  it.each([
    ["only the people lines and note were selected", lines("Agave · Thu, Dec 17", "", "Ana  ₱538.72 so far", "Liza  ₱538.70 so far", "JD  ₱538.72 so far", "", "Service charge not entered yet, so these are food only.")],
    ["so far in a chat list", lines("Ana: ₱100 so far", "Liza: ₱200 so far", "JD: ₱300 so far")],
    ["service charge not split in a chat list", lines("Ana: 100", "Liza: 200", "JD: 300", "Service charge not split yet, so these are food only.")],
    ["not yet settled list", lines("Ana: 100", "Liza: 200", "JD: 300", "", "Not yet settled:", "  Pancit ×1 (Liza), no price")],
  ])("SL-13 F3 partial copy, %s: not issued without a review", async (_, text) => {
    seedThree();
    const r = await review(text);
    if (!r.read.ok || r.checks.blockers.length) return;
    const filled = await fillIn(text);
    if (filled.fill.openPoints.length) return;
    const made = await issue(filled);
    expect(made.billed, "issued as final with no tick").toBeNull();
  });
  it("SL-14 a waiter ticket is refused with what to copy instead", () => {
    const ticket = lines("Agave", "", "Sisig ×2", "  - Regular ×1", "  - Large · no ice ×1", "Tea ×1", "", "Total: 3 items");
    for (const t of [ticket, collapse(ticket)]) {
      const read = readBill(t);
      expect(read).toMatchObject({ ok: false, reason: "waiter-ticket", message: "This is an order for the waiter. Copy the KKB summary instead." });
    }
  });
  it.each([["as copied", (t: string) => t], ["spaces collapsed", collapse]] as const)("SL-15 an order-only summary %s fills By items with blank prices and the right eaters", async (_, shape) => {
    const liza = addUser("Liza Ramos");
    const jd = addUser("JD");
    const filled = await fillIn(shape(SALO.ORDERS.text));
    expect(filled.fill.method).toBe("ITEMS");
    expect(filled.fill.totalText).toBe("");
    expect(filled.fill.items.every((i) => i.priceText === "")).toBe(true);
    const a = admin.id;
    const got = Object.fromEntries(filled.fill.items.map((i) => [i.label, [...i.assignees].sort()]));
    expect(got).toEqual({
      "Sisig ₱350 ×2": [a],
      "Pancit = 100 ×1": [liza.id],
      "Total ×1": [liza.id],
      "Tea ×1": [jd.id],
      "Nachos ×1": [liza.id, jd.id].sort(),
      "Rice ×5": [a, liza.id, jd.id].sort(),
      "Ice ×1": [],
    });
    expect("waiting" in draftOf(filled)).toBe(true);
    expect(filled.bill.people.every((p) => p.amountMinor === null)).toBe(true);
  });

  it("SL-16 a text with payments makes the admin choose; neither is picked beforehand", async () => {
    seedThree();
    for (const key of ["PAID", "PARTIAL", "OVERPAID", "WHOPAID"]) {
      const r = await review(SALO[key].text);
      expect(r.checks.blockers.map((b) => b.code), key).toContain("payments");
    }
    for (const key of ["PLAIN", "UNRECORDED"]) {
      const r = await review(SALO[key].text);
      expect(r.checks.blockers.map((b) => b.code), key).not.toContain("payments");
    }
  });
  it.each(["PAID", "PARTIAL", "OVERPAID", "WHOPAID"])("SL-17 %s full shares bills everyone in full and records no payment", async (key) => {
    seedThree();
    const filled = await fillIn(SALO[key].text, { amounts: "full" });
    const made = await issue(filled);
    expect(made.billed).toEqual({ Liza: 58679, JD: 58682 });
    expect(bills()[0].totalMinor).toBe(176043);
    expect(db.select().from(s.payments).all()).toEqual([]);
    expect(statements().every((x) => x.status === "UNPAID" && x.outstandingMinor === x.amountMinor)).toBe(true);
  });
  it.each([
    ["PAID", { JD: 58682 }, 117364],
    ["PARTIAL", { Liza: 48679, JD: 28682 }, 136043],
    ["OVERPAID", { JD: 58682 }, 117364],
    ["WHOPAID", { JD: 58682 }, 117364],
  ] as const)("SL-18 %s only what's left: friends' balances, own share in full, no payment records", async (key, expected, total) => {
    seedThree();
    const made = await issue(await fillIn(SALO[key].text, { amounts: "remaining" }));
    expect(made.error).toBeNull();
    expect(made.billed).toEqual(expected);
    expect(bills()[0].totalMinor).toBe(total);
    expect(db.select().from(s.payments).all()).toEqual([]);
  });
  it.each([["as copied", (t: string) => t], ["spaces collapsed", collapse]] as const)("SL-20 payment rows with tricky names %s keep each balance with its owner", (_, shape) => {
    const read = readBill(shape(SALO.TRICKYPAID.text));
    if (!read.ok) throw new Error(read.message);
    expect(read.bill.people.map((p) => p.name)).toEqual(SALO.TRICKYPAID.shares!.map((x) => x[0]));
    expect(read.bill.people.map((p) => p.balanceMinor)).toEqual(SALO.TRICKYPAID.shares!.map((x, i) => x[1] - 1000 * i));
  });
  it("SL-19 a balance the text doesn't give is blank, never ₱0, and the person stays", async () => {
    const { liza, jd } = seedThree();
    const filled = await fillIn(SALO.PAIDSOFAR.text, { amounts: "remaining" });
    expect(filled.fill.rows[liza.id]).toBe("");
    expect(filled.fill.rows[jd.id]).toBe("");
    expect(filled.fill.totalText).toBe("");
  });
});

// ================================================================ money: other formats
const seedPals = () => ({ liza: addUser("Liza"), jd: addUser("JD"), bea: addUser("Bea") });
const PALS = { Liza: 58679, JD: 58680, Bea: 60878 };

describe("ChatGPT, tables, CSV, JSON and chat text", () => {
  const table = lines("| Name | Food | Service | Total |", "|------|------|---------|-------|", "| Ana | 538.72 | 48.10 | 586.82 |", "| Liza | 538.70 | 48.09 | 586.79 |", "| JD | 538.71 | 48.09 | 586.80 |", "| Bea | 560.69 | 48.09 | 608.78 |");
  const exact: [string, string][] = [
    ["list with dashes title", lines("Dinner — December 17", "", "Ana: ₱586.82", "Liza: ₱586.79", "JD: ₱586.80", "Bea: ₱608.78", "", "Total: ₱2,369.19")],
    ["Markdown table", table],
    ["Markdown table with total row and paragraphs", lines("Sure! Here's the breakdown. The service charge of ₱192.37 was split by food.", "", "**Agave**", "", table, "| **Total** | **2,176.82** | **192.37** | **2,369.19** |", "", "Let me know if you'd like it split equally instead.")],
    ["table without a Total column", lines("| Participant | Food | Service charge |", "|---|---|---|", "| Ana | 538.72 | 48.10 |", "| Liza | 538.70 | 48.09 |", "| JD | 538.71 | 48.09 |", "| Bea | 560.69 | 48.09 |")],
    ["table: Subtotal beside Food is not added twice", lines("| Member | Food | Subtotal | Service |", "|---|---|---|---|", "| Ana | 538.72 | 538.72 | 48.10 |", "| Liza | 538.70 | 538.70 | 48.09 |", "| JD | 538.71 | 538.71 | 48.09 |", "| Bea | 560.69 | 560.69 | 48.09 |")],
    ["table: negative discount column", lines("| Name | Food | Service | Discount |", "|---|---|---|---|", "| Ana | 586.82 | 10 | -10 |", "| Liza | 586.79 | 10 | −10 |", "| JD | 586.80 | 10 | ₱10 |", "| Bea | 608.78 | 0 | 0 |")],
    ["table: Final amount wins over Total-like parts", lines("| Name | Subtotal | Final amount |", "|---|---|---|", "| Ana | 1 | 586.82 |", "| Liza | 1 | 586.79 |", "| JD | 1 | 586.80 |", "| Bea | 1 | 608.78 |")],
    ["CSV with quotes", lines('Name,Total', '"Ana","586.82"', '"Liza","₱586.79"', 'JD,586.80', 'Bea,"608.78"')],
    ["tab separated", lines("Name\tFood\tService\tTotal", "Ana\t538.72\t48.10\t586.82", "Liza\t538.70\t48.09\t586.79", "JD\t538.71\t48.09\t586.80", "Bea\t560.69\t48.09\t608.78")],
    ["CSV without a header", lines("Ana,586.82", "Liza,586.79", "JD,586.80", "Bea,608.78")],
    ["CSV amount beside service is the food part", lines("Name,Amount,Service charge", "Ana,538.72,48.10", "Liza,538.70,48.09", "JD,538.71,48.09", "Bea,560.69,48.09")],
    ["JSON list", JSON.stringify([{ name: "Ana", amount: 586.82 }, { name: "Liza", amount: "₱586.79" }, { name: "JD", amount: "586.80" }, { name: "Bea", amount: 608.78 }])],
    ["JSON object with people", JSON.stringify({ title: "Agave", date: "Dec 17", total: 2369.19, participants: [{ member: "Ana", total: 586.82 }, { member: "Liza", total: 586.79 }, { member: "JD", total: 586.8, food: 538.71 }, { member: "Bea", total: 608.78 }] })],
    ["JSON participant keys", JSON.stringify([{ participant: "Ana", total: 586.82 }, { participant: "Liza", total: 586.79 }, { participant: "JD", total: 586.8 }, { participant: "Bea", total: 608.78 }])],
    ["JSON finalAmount keys", JSON.stringify([{ name: "Ana", food: 1, finalAmount: 586.82 }, { name: "Liza", food: 1, finalAmount: 586.79 }, { name: "JD", food: 1, finalAmount: 586.8 }, { name: "Bea", food: 1, finalAmount: 608.78 }])],
    ["JSON name to amount", JSON.stringify({ Ana: 586.82, Liza: 586.79, JD: 586.8, Bea: 608.78, Total: 2369.19 })],
    ["JSON in a ChatGPT code fence", lines("```json", '[{"name":"Ana","amount":586.82},{"name":"Liza","amount":586.79},{"name":"JD","amount":586.80},{"name":"Bea","amount":608.78}]', "```")],
    ["Messenger bullets, bold, numbering", lines("Agave - Dec 17", "1. **Ana**: PHP 586.82", "2) Liza - ₱586.79", "• JD ₱586.80", "- Bea 608.78", "GCash 0917 123 4567", "Pay by 12/20 pls")],
    ["Messenger with times", lines("[10:32 PM] Ana: P586.82", "[10:32 PM] Liza: Php586.79", "[10:33 PM] JD: 586.80", "[10:33 PM] Bea: 608.78")],
    ["a + b = c", lines("Ana: 538.72 + 48.10 = 586.82", "Liza: 538.70 + 48.09 = 586.79", "JD: 538.71 + 48.09 = 586.80", "Bea: 560.69 + 48.09 = 608.78")],
    ["summary lines after the list", lines("Ana: ₱586.82", "Liza: ₱586.79", "JD: ₱586.80", "Bea: ₱608.78", "", "Subtotal: ₱2,176.82", "Service charge: ₱192.37", "Grand Total: ₱2,369.19")],
    ["a title with a year and number", lines("Christmas party 2026", "Ana: 586.82", "Liza: 586.79", "JD: 586.80", "Bea: 608.78", "Total: 2369.19")],
  ];
  it.each(exact)("FM-01 %s bills exactly its amounts", async (_, text) => {
    seedPals();
    const filled = await fillIn(text);
    const made = await issue(filled);
    expect(made.waiting).toBeNull();
    expect(made.error).toBeNull();
    expect(made.billed).toEqual(PALS);
    expect(bills()[0].totalMinor).toBe(236919);
  });
  const bold = (total: string) => lines("| Name | Total |", "|------|-------|", "| Liza | ₱100.00 |", "| JD | ₱200.00 |", `| **Total** | **${total}** |`);
  it("FM-15 BLOCKER B1 a bold total row that doesn't add up is flagged, not replaced by the sum", async () => {
    seedPals();
    const made = await issue(await fillIn(bold("₱330.00")));
    expect(made.billed, "issued although the text says ₱330.00 and the shares are ₱300.00").toBeNull();
  });
  it("FM-16 BLOCKER B1 a bold total row is read as the total", () => {
    const read = readBill(bold("₱300.00"));
    expect(read.ok && read.bill.totalMinor).toBe(30000);
  });
  it("FM-17 BLOCKER B1 a bold amount column is read", () => {
    const read = readBill(lines("| Name | Food | Total |", "|---|---|---|", "| Liza | 90 | **₱100.00** |", "| JD | 180 | **₱200.00** |"));
    expect(read.ok && read.bill.people.map((p) => p.amountMinor)).toEqual([10000, 20000]);
  });
  it("FM-18 BLOCKER B1 a bold paid cell still counts for 'only what's left'", async () => {
    const { liza, jd } = seedPals();
    const filled = await fillIn(lines("| Name | Total | Paid |", "|---|---|---|", "| Liza | 200 | **150** |", "| JD | 300 | 0 |"), { amounts: "remaining" });
    expect(filled.fill.rows[liza.id]).toBe("50.00");
    expect(filled.fill.rows[jd.id]).toBe("300.00");
  });

  it("FM-19 F1 headerless CSV with an unquoted thousands amount bills everyone or nobody", async () => {
    seedPals();
    await exactOrHeld(lines("Liza,100", "JD,12,345", "Bea,300", "Gio,5"), { Liza: 10000, JD: 1234500, Bea: 30000, Gio: 500 });
  });
  it("FM-20 F2 'Service Fee' and 'Total Due' columns bill the final amount or nothing", async () => {
    seedPals();
    await exactOrHeld(lines("| Name | Food | Service Fee | Total Due |", "|---|---|---|---|", "| Liza | 90 | 10 | 100 |", "| JD | 180 | 20 | 200 |"), { Liza: 10000, JD: 20000 });
  });
  it("FM-21 F4 someone marked paid in a chat list is not billed in full without being asked", async () => {
    seedPals();
    const r = await review(lines("Liza: ₱100", "JD: ₱200 (paid)", "Bea: ₱300"));
    expect(r.checks.blockers.map((b) => b.code)).toContain("payments");
  });
  it("FM-22 F5 a per-person breakdown block names the people, not 'Food'", () => {
    const read = readBill(lines("**Liza**", "- Food: ₱90", "- Service: ₱10", "- Total: ₱100", "", "**JD**", "- Food: ₱180", "- Service: ₱20", "- Total: ₱200"));
    expect(read.ok && read.bill.people.map((p) => [p.name, p.amountMinor])).toEqual([["Liza", 10000], ["JD", 20000]]);
  });

  it("FM-02 the ChatGPT example of 8 people reads each amount and the total", () => {
    const amounts = ["586.82", "586.79", "586.82", "586.80", "586.80", "586.81", "608.78", "499.84"];
    const names = ["Ana", "Liza", "JD", "Bea", "Rico", "Enzo", "Jo", "Nico"];
    const read = readBill(lines("Dinner — December 17", "", ...names.map((n, i) => `${n}: ₱${amounts[i]}`), "", "Total: ₱4,629.46"));
    if (!read.ok) throw new Error(read.message);
    expect(read.bill.people.map((p) => p.amountMinor)).toEqual([58682, 58679, 58682, 58680, 58680, 58681, 60878, 49984]);
    expect(read.bill.totalMinor).toBe(462946);
  });

  const heldAll: [string, string][] = [
    ["shares add up only without the service line", lines("Ana: 100", "Liza: 200", "JD: 300", "Service charge: 60", "Total: 660")],
    ["a discount line and no total", lines("Ana: 100", "Liza: 200", "JD: 300", "Discount: -60")],
    ["a VAT line and no total", lines("Ana: 100", "Liza: 200", "JD: 300", "VAT: 72")],
    ["a tip line and a delivery line, no total", lines("Ana: 100", "Liza: 200", "JD: 300", "Tip: 50", "Delivery fee: 49")],
    ["total differs by a centavo", lines("Ana: 100", "Liza: 200", "JD: 300", "Total: 600.01")],
    ["two different totals", lines("Ana: 100", "Liza: 200", "JD: 300", "Total: 600", "Grand total: 660")],
    ["only a subtotal that differs", lines("Ana: 100", "Liza: 200", "JD: 300", "Service charge: 60", "Subtotal: 600")],
    ["a missing amount with a total", lines("Name,Total", "Ana,100", "Liza,", "JD,300", "Total,400")],
    ["a negative final amount", lines("Ana: 500", "Liza: -100", "JD: 300", "Total: 800")],
    ["more than two decimals", lines("Ana: ₱100.00", "Liza: ₱200.005", "JD: ₱300.00")],
    ["comma decimals", lines("Ana: 100.00", "Liza: 50,50", "JD: 300.00")],
    ["another currency", lines("Ana: ₱100.00", "Liza: $20.00", "JD: ₱300.00")],
    ["USD words", lines("Ana: ₱100.00", "Liza: USD 20.00", "JD: ₱300.00")],
    ["two amounts and no equals", lines("Ana: ₱100.00", "Liza: ₱200.00 ₱20.00", "JD: ₱300.00")],
    ["unquoted thousands in CSV", lines("Name,Total", "Ana,100", "Liza,1,760.43", "JD,300")],
    ["JSON missing amount", JSON.stringify([{ name: "Ana", amount: 100 }, { name: "Liza" }, { name: "JD", amount: 300 }])],
    ["JSON three decimals", JSON.stringify([{ name: "Ana", amount: 100 }, { name: "Liza", amount: 200.005 }, { name: "JD", amount: 300 }])],
    ["JSON boolean, null and object amounts", JSON.stringify([{ name: "Ana", amount: true }, { name: "Liza", amount: null }, { name: "JD", amount: { v: 1 } }])],
    ["JSON absurd amount", '[{"name":"Ana","amount":100},{"name":"Liza","amount":1e21},{"name":"JD","amount":300}]'],
    ["table with a yes/blank amount", lines("| Name | Amount |", "|---|---|", "| Ana | 100 |", "| Liza | TBD |", "| JD | 300 |")],
    ["Messenger minus touching the number", lines("Ana: 100", "Liza: ₱-200", "JD: 300")],
  ];
  it.each(heldAll)("FM-03 %s can't be issued as it stands", async (_, text) => {
    seedPals();
    const r = await review(text);
    if (!r.read.ok || r.checks.blockers.length) return;
    const made = await issue(await fillIn(text));
    expect(made.billed, `issued ${JSON.stringify(made.billed)}`).toBeNull();
    expect(bills()).toEqual([]);
  });
  it("FM-04 never a service or discount line as a person", () => {
    const labels = ["Total", "Grand total", "Subtotal", "Sub-total", "Service", "Service charge", "Service Charge (10%)", "VAT", "VAT (12%)", "Tax", "Tip", "Delivery", "Delivery fee", "Discount", "Senior discount", "PWD discount", "Total bill", "Total amount"];
    for (const label of labels) {
      const read = readBill(lines("Ana: 100", "Liza: 200", `${label}: 30`, "Total: 330"));
      expect(read.ok && read.bill.people.map((p) => p.name), label).toEqual(["Ana", "Liza"]);
    }
  });
  it("FM-05 GCash numbers, dates and times are never amounts", () => {
    const noise = ["GCash 0917 123 4567", "GCash: 09171234567", "GCash - 0917-123-4567", "Maya: 0998 765 4321", "Date: December 17", "Dec 17", "Due: Dec 20", "Due - 12/20/2026", "17 December 2026", "2026-12-17", "10:32 PM"];
    for (const n of noise) {
      const read = readBill(lines("Ana: 100", "Liza: 200", n, "Total: 300"));
      expect(read.ok && read.bill.people.map((p) => [p.name, p.amountMinor]), n).toEqual([["Ana", 10000], ["Liza", 20000]]);
    }
  });
  it("FM-06 'Ana 586.82' and 'Liza 500' are read without a colon", () => {
    const read = readBill(lines("Ana 586.82", "Liza 500", "JD: 1"));
    if (!read.ok) throw new Error(read.message);
    expect(read.bill.people.map((p) => [p.name, p.amountMinor])).toEqual([["Ana", 58682], ["Liza", 50000], ["JD", 100]]);
    expect(read.bill.unused).toEqual([]);
  });
  it("FM-07 payments in columns: paid and balance are offered, never recorded", async () => {
    seedPals();
    const text = lines("Name,Total,Amount paid,Remaining balance", "Ana,100,0,100", "Liza,200,50,150", "JD,300,300,0", "Bea,400,,400");
    const r = await review(text);
    expect(r.checks.blockers.map((b) => b.code)).toContain("payments");
    const made = await issue(await fillIn(text, { amounts: "remaining" }));
    expect(made.billed).toEqual({ Liza: 15000, Bea: 40000 });
    expect(bills()[0].totalMinor).toBe(65000);
    expect(db.select().from(s.payments).all()).toEqual([]);
  });
  it("FM-08 amount due beside Total is the balance", async () => {
    seedPals();
    const text = lines("| Name | Total | Amount due |", "|---|---|---|", "| Liza | 200 | 150 |", "| JD | 300 | 300 |");
    expect((await issue(await fillIn(text, { amounts: "full" }))).billed).toEqual({ Liza: 20000, JD: 30000 });
    expect((await issue(await fillIn(text, { amounts: "remaining" }))).billed).toEqual({ Liza: 15000, JD: 30000 });
  });
  it("FM-09 remaining balances keep a mismatch a mismatch", async () => {
    seedPals();
    const text = lines("Name,Total,Paid", "Liza,200,50", "JD,300,0", "Total,600,");
    const filled = await fillIn(text, { amounts: "remaining" });
    expect((await issue(filled)).billed).toBeNull();
  });
  it("FM-10 the date joins the name; a long name is cut to 80 and keeps the date", () => {
    const fill = (first: string) => {
      const read = readBill(lines(first, "Liza: 1"));
      if (!read.ok) throw new Error(read.message);
      return fillBuilder({ bill: read.bill, ids: ["x"], amounts: "full", currentUserId: admin.id }).title;
    };
    expect(fill("Agave · Thu, Dec 17")).toBe("Agave · Dec 17");
    expect(fill("Agave — December 17")).toBe("Agave · December 17");
    expect(fill("Agave - Dec 17")).toBe("Agave · Dec 17");
    expect(fill("Agave - Makati")).toBe("Agave - Makati");
    const long = fill(`${"Very long restaurant ".repeat(8)}· Thu, Dec 17`)!;
    expect(long.length).toBeLessThanOrEqual(80);
    expect(long.endsWith("· Dec 17")).toBe(true);
    const none = readBill(lines("Liza: 1", "JD: 2"));
    expect(none.ok && fillBuilder({ bill: none.bill, ids: ["x", "y"], amounts: "full", currentUserId: admin.id }).title).toBeNull();
  });
  it("FM-11 __proto__ and constructor keys pollute nothing and invent no amounts", () => {
    for (const text of ['{"__proto__":100,"Liza":200}', '[{"__proto__":{"amount":5,"name":"Evil"},"name":"Liza"}]', '{"constructor":{"prototype":{"amount":9}},"people":[{"name":"Liza"}]}', '[{"constructor":1,"name":"Liza","amount":2},{"toString":3,"name":"JD"}]', '{"toString":5,"constructor":6,"hasOwnProperty":7}', '{"people":[{"name":"__proto__","amount":1}]}']) {
      const read = readBill(text);
      if (!read.ok) continue;
      for (const p of read.bill.people) {
        expect(typeof p.name, text).toBe("string");
        expect(p.amountMinor === null || Number.isInteger(p.amountMinor), text).toBe(true);
        if (p.name === "Liza" && !text.includes('"Liza":200') && !text.includes('"amount":2')) expect(p.amountMinor, text).toBeNull();
      }
    }
    expect(({} as { amount?: unknown }).amount).toBeUndefined();
    expect(({} as { name?: unknown }).name).toBeUndefined();
    expect(Object.prototype.toString.call({})).toBe("[object Object]");
  });
  it("FM-12 scripts, formulas, invisibles and right-to-left marks come out as plain clean text", async () => {
    const read = readBill(lines("Name,Total", '"<script>alert(1)</script>",10', '"=HYPERLINK(""http://x"")",20', "Li\u202Eza\u200B Ram\u200Bos,30"));
    if (!read.ok) throw new Error(read.message);
    expect(read.bill.people.map((p) => p.name)).toEqual(["<script>alert(1)</script>", '=HYPERLINK("http://x")', "Liza Ramos"]);
    const liza = addUser("Liza Ramos");
    expect(matchNames(read.bill.people, listParticipants(db), admin.id)[2]).toMatchObject({ kind: "matched", id: liza.id });
  });
  it("FM-13 limits: 20,000 characters, 50 people, 60 dishes", () => {
    const pad = (n: number) => {
      const head = "Ana: 1\nLiza: 2\n";
      return head + "x".repeat(n - head.length);
    };
    expect(readBill(pad(20_000)).ok).toBe(true);
    expect(readBill(pad(20_001))).toMatchObject({ ok: false, reason: "too-long" });
    const people = (n: number) => Array.from({ length: n }, (_, i) => `P${String.fromCharCode(97 + Math.floor(i / 26))}${String.fromCharCode(97 + (i % 26))}: 1`).join("\n");
    expect(readBill(people(50)).ok).toBe(true);
    expect(readBill(people(51))).toMatchObject({ ok: false, reason: "too-long" });
    const dishes = (n: number) => lines("Agave · Thu, Dec 17", "Who ordered what (round 1)", "", `Ana: ${n} items`, ...Array.from({ length: n }, (_, i) => `  Dish ${i} ×1`), "", `Total: ${n} items · no prices included`, "Made with Salo");
    expect(readBill(dishes(60)).ok).toBe(true);
    expect(readBill(dishes(61))).toMatchObject({ ok: false, reason: "too-long" });
    expect(readBill("")).toMatchObject({ ok: false, reason: "nothing-found" });
    expect(readBill("   \n\n ")).toMatchObject({ ok: false, reason: "nothing-found" });
    expect(readBill("just chatting about lunch")).toMatchObject({ ok: false, reason: "nothing-found" });
  });
  it("FM-14 hostile and huge text finishes fast and never throws", () => {
    const fill = (unit: string, head = "") => (head + unit.repeat(Math.ceil(20_000 / unit.length))).slice(0, 20_000);
    const units = ["a", " ", "\t", "₱", "1", "1,", "1.", "- ", "|", '"', '""', ",", "[", "{", '{"a":', "*", "**a", "=", "= ", "+ ", "(", "(a) ", ":", " : ", "· ", " — ", " - ", "a ", "a  ₱", "1 2 ", "P1 ", "₱1 + ", "[1:00] ", "Dec ", "0 ", "×1 ", " ×", ": 1 items", "\n", "\r", "a\n", "|\n", "| a |\n", "a,\n", '"\n', "\u200B", "é", "e\u0301", "🎉", " paid ", " · paid", "so far ", "a ₱1 so far", "<", "</", "Total ", "so far\n"];
    const heads = ["", "Made with Salo\n", "Total not final: ", "Name,Total\n", "| Name | Total |\n", "[", "Who ordered what\nAna: 1 item\n  ", "Ana ₱", "Ana: ", "Made with Salo\nPayments\n  ", "Made with Salo\nPayments\n  Ana paid ₱1 · "];
    let worst = { ms: 0, text: "" };
    for (const unit of units) {
      for (const head of heads) {
        const text = fill(unit, head);
        const started = performance.now();
        readBill(text);
        const ms = performance.now() - started;
        if (ms > worst.ms) worst = { ms, text: JSON.stringify(head + unit) };
      }
    }
    const started = performance.now();
    readBill("[".repeat(10_000) + "]".repeat(10_000));
    readBill(`{"a":`.repeat(3_000) + "1" + "}".repeat(3_000));
    readBill("a".repeat(5_000_000));
    expect(performance.now() - started).toBeLessThan(1500);
    expect(worst.ms, worst.text).toBeLessThan(1000);
  });
});

// ================================================================ matching and review
describe("matching and review", () => {
  const match = (name: string) => matchNames([{ name, matchName: name.replace(/ \((2|3|left)\)$/, "") }], listParticipants(db), admin.id)[0];

  it("MT-01 full name or nickname, ignoring case, accents and spaces, matches by itself", () => {
    const liza = addUser("Liza Ramos");
    const z = guest("Zoë Cruz");
    giveAlias(liza, "Lisa");
    for (const n of ["liza ramos", "LIZA   RAMOS", "Líza Ramos", "lisa", "LÍSA"]) expect(match(n), n).toMatchObject({ kind: "matched", id: liza.id });
    expect(match("Zoe Cruz")).toMatchObject({ kind: "matched", id: z.id });
  });
  it("MT-02 first name, part or a typo is only suggested", () => {
    const liza = addUser("Liza Ramos");
    for (const n of ["Liza", "Ramos", "Lizza Ramos", "Liza Ramoz"]) expect(match(n), n).toMatchObject({ kind: "suggested", id: liza.id });
  });
  it("MT-03 a full name that is also another's first name is only suggested", () => {
    const jd = addUser("JD");
    addUser("JD Cruz");
    expect(match("JD")).toMatchObject({ kind: "suggested", id: jd.id });
  });
  it("MT-04 two people who fit, or two letters off a short name, is nobody", () => {
    addUser("Liza Ramos");
    addUser("Liza Cruz");
    addUser("Sam Uy");
    addUser("Sam Uy");
    addUser("Bong");
    expect(match("Liza").kind).toBe("none");
    expect(match("Sam Uy").kind).toBe("none");
    expect(match("Bang!!").kind).toBe("none");
  });
  it("MT-05 (2) and (3) are never matched by themselves; deactivated people are never matched", () => {
    addUser("Liza");
    const d = addUser("Dee Uy", { isActive: false });
    giveAlias(d, "Didi");
    expect(match("Liza (2)").kind).not.toBe("matched");
    expect(match("Liza (3)").kind).not.toBe("matched");
    expect(match("Dee Uy").kind).toBe("none");
    expect(match("Didi").kind).toBe("none");
  });
  it("MT-06 a nickname that later collides with a rename or a new person stops matching by itself", async () => {
    const liza = addUser("Liza Ramos");
    const jd = addUser("JD Cruz");
    await save(liza.id, "Lisa, Jojo");
    expect(match("Lisa")).toMatchObject({ kind: "matched", id: liza.id });
    expect(updateOwnName(db, { userId: jd.id, name: "Lisa" }).ok).toBe(true);
    expect(match("Lisa").kind).not.toBe("matched");
    guest("Jojo");
    expect(match("Jojo").kind).not.toBe("matched");
  });
  it("MT-07 a nickname given while its namesake was deactivated doesn't match after they return", async () => {
    const liza = addUser("Liza Ramos");
    const gio = addUser("Gio", { isActive: false });
    expect((await save(liza.id, "Gio")).error).toBeUndefined();
    setUser(gio, { isActive: true });
    expect(match("Gio").kind).not.toBe("matched");
  });
  it("RV-01 every name needs a choice and a person can be chosen once", async () => {
    const liza = addUser("Liza");
    const text = lines("Liza: 100", "Lisa: 200");
    const r = await review(text, { choose: (name) => (name === "Lisa" ? null : undefined) });
    expect(r.checks.blockers.map((b) => b.code)).toContain("unchosen");
    const twice = await review(text, { choose: () => ({ kind: "person", id: liza.id }) });
    expect(twice.checks.blockers.filter((b) => b.code === "twice").flatMap((b) => b.rows).sort()).toContain(1);
    const guests = await review(lines("Kit: 100", "kit: 200"), { choose: () => ({ kind: "guest" }) });
    expect(guests.checks.blockers.map((b) => b.code)).toContain("twice");
  });
  it("RV-02 leaving someone out keeps the text's total and names the gap", async () => {
    seedPals();
    const text = lines("Liza: 586.79", "JD: 586.80", "Bea: 608.78", "Total: 1782.37");
    const options: PasteOptions = { choose: (name) => (name === "Bea" ? { kind: "skip" } : undefined) };
    const r = await review(text, options);
    expect(r.checks.total).toMatchObject({ tone: "warning" });
    expect(r.checks.total!.message).toMatch(/608\.78 less than the total in the text \(left out: Bea\)/);
    const filled = await fillIn(text, options);
    expect(filled.fill.totalText.replace(/,/g, "")).toBe("1782.37");
    expect((await issue(filled)).billed).toBeNull();
  });
  it("RV-03 the admin not in the text is left out with a share of ₱0", async () => {
    seedPals();
    const r = await review(lines("Liza: 100", "JD: 200"));
    expect(r.checks.notInBill).toBe("You're not in this bill, so your share is ₱0.");
    const filled = await fillIn(lines("Liza: 100", "JD: 200"));
    expect(Object.keys(filled.fill.rows)).not.toContain(admin.id);
    expect((await issue(filled)).billed).toEqual({ Liza: 10000, JD: 20000 });
  });
  it("RV-04 pasting the same bill again warns, and doesn't block", async () => {
    seedThree();
    const first = await issue(await fillIn(SALO.PLAIN.text));
    const again = await review(SALO.PLAIN.text);
    expect(again.checks.duplicate?.id).toBe(first.billId);
    expect(again.checks.duplicate?.message).toContain("You may already have this one");
    expect(again.checks.blockers).toEqual([]);
  });
  it("RV-05 duplicate: same total and amounts under another name, or same name and total; not otherwise", async () => {
    seedThree();
    const first = await issue(await fillIn(SALO.PLAIN.text));
    expect((await review(SALO.PLAIN.text.replace("Agave", "Dinner"))).checks.duplicate?.id).toBe(first.billId);
    expect((await review(lines("agave · Thu, Dec 17", "Ana: 1,000", "Liza: 500", "JD: 260.43", "Total: 1760.43"))).checks.duplicate?.id).toBe(first.billId);
    expect((await review(lines("Other · Dec 1", "Ana: 1,000", "Liza: 500", "JD: 260.43", "Total: 1760.43"))).checks.duplicate).toBeNull();
    expect(cancelBill(db, { billId: first.billId!, actorId: admin.id, reason: "wrong one" }).ok).toBe(true);
    expect((await review(SALO.PLAIN.text)).checks.duplicate).toBeNull();
  });
  it("RV-06 a bill made from the remaining balances is found when the same text is pasted again", async () => {
    seedThree();
    const first = await issue(await fillIn(SALO.PARTIAL.text, { amounts: "remaining" }));
    const again = await review(SALO.PARTIAL.text, { amounts: "remaining" });
    expect(again.checks.duplicate?.id).toBe(first.billId);
  });
  it("RV-07 before-service shares are called out and nothing is added", async () => {
    seedPals();
    const text = lines("Liza: 100", "JD: 200", "Service charge: 30", "Total: 330");
    const r = await review(text);
    expect(r.checks.beforeCharges).toBeTruthy();
    expect(r.bill.people.map((p) => p.amountMinor)).toEqual([10000, 20000]);
  });
});

// ================================================================ createBill behind the paste
describe("createBillAction", () => {
  const exactSplit = (liza: User, jd: User) => ({ v: 1, totalMinor: 30000, method: "EXACT", entries: [{ userId: liza.id, amountMinor: 10000 }, { userId: jd.id, amountMinor: 20000 }] });

  it("CB-01 a member, a signed-out caller and a stale admin session create nothing", async () => {
    const { liza, jd } = seedThree();
    for (const [who, over, tag] of [[liza, {}, /NOT_FOUND/], [null, {}, /REDIRECT/], [liza, { role: "ADMIN" }, /admin/i]] as const) {
      signIn(who, over);
      const made = await create(exactSplit(liza, jd));
      expect(made.went).toBeNull();
      expect(made.error).toMatch(tag);
    }
    expect(bills()).toEqual([]);
    expect(statements()).toEqual([]);
  });
  it("CB-02 the same form twice is one bill", async () => {
    const { liza, jd } = seedThree();
    const a = await create(exactSplit(liza, jd), { billId: "00000000-0000-4000-8000-000000000099" });
    const b = await create(exactSplit(liza, jd), { billId: "00000000-0000-4000-8000-000000000099" });
    expect([a.error, b.error]).toEqual([null, null]);
    expect(bills()).toHaveLength(1);
    expect(statements()).toHaveLength(2);
  });
  it("CB-03 the server checks a tampered split again: nothing is written", async () => {
    const { liza, jd } = seedThree();
    const gone = addUser("Dee", { isActive: false });
    const e = (userId: string, amountMinor: unknown) => ({ userId, amountMinor });
    const bad = [
      "{}", "", "not json", "null", "[]",
      ...[
        [e(liza.id, 10000), e(jd.id, 19999)],
        [e(liza.id, 40000), e(jd.id, -10000)],
        [e(liza.id, 10000.5), e(jd.id, 19999.5)],
        [e(liza.id, "10000"), e(jd.id, 20000)],
        [e(liza.id, null), e(jd.id, 30000)],
        [e(liza.id, 10000), e(liza.id, 20000)],
        [e("nobody", 30000)],
        [e(gone.id, 30000)],
        [],
      ].map((entries) => JSON.stringify({ v: 1, totalMinor: 30000, method: "EXACT", entries })),
    ];
    for (const split of bad) {
      const made = await create(split);
      expect(made.went, split).toBeNull();
      expect(made.error, split).toBeTruthy();
    }
    expect(bills()).toEqual([]);
    expect(statements()).toEqual([]);
    expect(db.select().from(s.emailLogs).all()).toEqual([]);
  });
  it("CB-04 nothing is issued or queued by reading, reviewing and filling in", async () => {
    seedThree();
    await fillIn(SALO.PLAIN.text);
    expect(bills()).toEqual([]);
    expect(statements()).toEqual([]);
    expect(db.select().from(s.emailLogs).all()).toEqual([]);
  });
});
