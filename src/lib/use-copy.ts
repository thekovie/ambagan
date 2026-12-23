import { useState } from "react";

/** Copies text. When the browser blocks it (typical on a plain-http home server) the caller shows the text to copy by hand. */
export function useCopy() {
  const [result, setResult] = useState<"copied" | "blocked" | null>(null);
  async function copy(text: string): Promise<boolean> {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      setResult("blocked");
      return false;
    }
    setResult("copied");
    setTimeout(() => setResult((current) => (current === "copied" ? null : current)), 2000);
    return true;
  }
  return { result, copy };
}
