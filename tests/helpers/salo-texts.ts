/** Text produced by Salo's own `kkbText`, `recordText` and `summaryText`, with made-up names. Pasted here as literals. */
const text = (...lines: string[]) => lines.join("\n");

export const PLAIN = text(
  "Agave · Thu, Dec 17",
  "",
  "Ana  ₱538.72 + ₱48.10 service = ₱586.82",
  "Liza  ₱538.70 + ₱48.09 service = ₱586.79",
  "JD  ₱538.72 + ₱48.10 service = ₱586.82",
  "",
  "Total ₱1,760.43",
  "Made with Salo",
);

export const DISCOUNTS_AND_RECORD = text(
  "Agave · Thu, Dec 17",
  "",
  "Ana  ₱960.00 + ₱115.86 service − ₱50.00 voucher ₱100 = less for Ana = ₱1,025.86",
  "Liza  ₱960.00 + ₱115.86 service − ₱192.00 senior citizen discount = ₱883.86",
  "JD  ₱400.00 + ₱48.28 service = ₱448.28",
  "",
  "Total ₱2,358.00",
  "",
  "Orders",
  "Round 1",
  "  Ana: Sisig ×1",
  "  Liza: Pancit ×1",
  "  JD: Tea ×1",
  "",
  "Served",
  "  0 of 3 plates served",
  "  Not served: Sisig ×1, Pancit ×1, Tea ×1",
  "",
  "Receipt",
  "  Receipt total ₱3,000.00 · ₱642.00 more than Salo's total",
  "  Senior citizen discount −₱192.00",
  "  Voucher ₱100 = less for Ana −₱50.00",
  "",
  "Payments",
  "  Ana paid ₱0.00 · ₱1,025.86 left",
  "  Liza paid ₱864.00 · ₱19.86 left",
  "  JD paid ₱300.00 · ₱148.28 left",
  "",
  "Made with Salo",
);

const UNPRICED = (note: string, reasons: string) =>
  text(
    "Agave · Thu, Dec 17",
    "",
    "Ana  ₱300.00 so far",
    "Liza  no prices yet",
    "",
    note,
    "",
    "Not yet settled:",
    "  Pancit ×1 (Liza), no price",
    "  ₱50 Siomai ×2 (Whole table)",
    "",
    `Total not final: ${reasons}`,
    "Made with Salo",
  );

export const UNFINISHED = UNPRICED("Service charge not entered yet, so these are food only.", "1 dish no price, 1 shared dish has no payer, service charge not entered");
export const UNSPLIT_SERVICE = UNPRICED("Service charge not split yet, so these are food only.", "1 dish no price, 1 shared dish has no payer");

export const UNASSIGNED_ADJUSTMENT = text(
  "Agave · Thu, Dec 17",
  "",
  "Ana  ₱538.72 + ₱64.17 service = ₱602.89 so far",
  "Liza  ₱538.70 + ₱64.17 service = ₱602.87 so far",
  "JD  ₱269.36 + ₱32.09 service = ₱301.45 so far",
  "",
  "Not assigned: Promotion discount −₱50.00",
  "",
  "Total not final: an adjustment isn't assigned",
  "Made with Salo",
);

export const PAID = text(
  "Agave · Thu, Dec 17",
  "",
  "Ana  ₱300.00",
  "Liza  ₱200.00",
  "JD  ₱50.00",
  "",
  "Total ₱550.00",
  "",
  "Payments",
  "  Ana paid ₱300.00 · paid",
  "  Liza paid ₱50.00 · ₱150.00 left",
  "  JD paid ₱90.00 · paid",
  "",
  "Made with Salo",
);

export const PENDING_CHANGE = text(
  "Agave · Thu, Dec 17",
  "",
  "Ana  ₱600.00 so far",
  "Liza  ₱100.00 so far",
  "",
  "Total not final: a change is pending with the waiter",
  "",
  "Orders",
  "Round 1",
  "  Ana: Sisig ×2",
  "  Liza: Tea ×1",
  "",
  "Corrections",
  "  Round 1: Sisig ×2 → ×1 (waiting for the waiter)",
  "",
  "Payments",
  "  None recorded",
  "",
  "Made with Salo",
);

export const ORDERS = text(
  "Agave · Thu, Dec 17",
  "Who ordered what (round 1)",
  "",
  "Ana (host): 2 items",
  "  Sisig ×2",
  "",
  "Liza: 1 item",
  "  Halo-halo (Less ice) ×1",
  "",
  "Barkada (shared by Liza, JD): 1 item",
  "  Pancit ×1",
  "",
  "Iba (members not set): 1 item",
  "  Lumpia ×1",
  "",
  "Whole table (shared by the table): 1 item",
  "  Crispy Pata ×1",
  "",
  "Not assigned (not assigned to anyone): 3 items",
  "  Rice ×3",
  "",
  "Total: 9 items · no prices included",
  "Made with Salo",
);

export const WAITER_TICKET = text("Agave", "", "Sisig ×2", "  - Large ×1", "  - Regular ×1", "Tea ×1", "", "Total: 3 items");

/** What a chat app may do on the way: collapse double spaces and trim indents. */
export const mangled = (salo: string) =>
  salo
    .split("\n")
    .map((line) => line.trim().replace(/ {2,}/g, " "))
    .join("\n");
