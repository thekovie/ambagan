/** One row per wallet or bank whose receipts we recognise. */
export interface ProviderRule {
  code: "GCASH" | "MAYA" | "MARIBANK" | "GOTYME" | "BPI" | "BDO" | "UNIONBANK" | "RCBC" | "METROBANK" | "LANDBANK";
  /** As listed in the payment form's "Paid using". */
  app: string;
  alias: RegExp;
  /** Set only when a published source says the reference is this many digits (docs/ocr.md). */
  referenceDigits?: number;
}

export const PROVIDERS: ProviderRule[] = [
  { code: "GCASH", app: "GCash", alias: /g\s?cash/i, referenceDigits: 13 },
  { code: "MARIBANK", app: "MariBank", alias: /mari\s?bank|sea\s?bank/i },
  { code: "MAYA", app: "Maya", alias: /pay\s?maya|maya/i },
  { code: "GOTYME", app: "GoTyme", alias: /go\s?tyme/i },
  { code: "BPI", app: "BPI", alias: /\bbpi\b/i },
  { code: "BDO", app: "BDO", alias: /\bbdo\b/i },
  { code: "UNIONBANK", app: "UnionBank", alias: /union\s?bank/i },
  { code: "RCBC", app: "RCBC", alias: /\brcbc\b/i },
  { code: "METROBANK", app: "Metrobank", alias: /metro\s?bank/i },
  { code: "LANDBANK", app: "Landbank", alias: /land\s?bank/i },
];

/** Where the money went, not the app that sent it: "Transfer to GCash", or "Bank: GCash". */
const DESTINATION = /^(?:(?:transfer(?:red)?|send|sent|pay(?:ment)?)\s+to|to|recipient|beneficiary|destination|(?:receiving\s+|recipient\s+)?bank(?=\s*:))\b\W*(.*)$/i;

const SENDER = /\b(?:via|from)\b/i;
const namesProvider = (text: string) => PROVIDERS.some((provider) => provider.alias.test(text));

/** The bank may sit up to two lines below "Send to" (name, then bank), unless that line already names it. */
function isDestination(lines: string[], i: number): boolean {
  if (DESTINATION.test(lines[i])) return true;
  if (SENDER.test(lines[i])) return false;
  return lines.slice(Math.max(0, i - 2), i).some((line) => {
    const inline = DESTINATION.exec(line)?.[1];
    return inline !== undefined && !namesProvider(inline);
  });
}

/** The earliest mention outside a destination line wins: the header comes first. */
export function detectProvider(lines: string[]): ProviderRule | null {
  const own = lines.filter((_, i) => !isDestination(lines, i));
  const text = own.join("\n");
  let best: ProviderRule | null = null;
  let at = Infinity;
  for (const provider of PROVIDERS) {
    const found = text.search(provider.alias);
    if (found !== -1 && found < at) [best, at] = [provider, found];
  }
  return best;
}
