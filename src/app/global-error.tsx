"use client";

import { useEffect } from "react";
import { ErrorView } from "@/components/error-view";
import { errorDigest } from "@/lib/error-digest";
import { nunito } from "./fonts";
import "./globals.css";

/**
 * Last resort: the root layout itself failed, so this replaces it. It brings its own document, styles and font, and
 * applies the saved theme in an effect (an inline script would need the CSP nonce, which isn't available here).
 */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    try {
      const saved = localStorage.getItem("theme");
      document.documentElement.classList.toggle("dark", saved ? saved === "dark" : matchMedia("(prefers-color-scheme: dark)").matches);
    } catch {
      // Storage blocked: stay with the default theme.
    }
  }, []);

  return (
    <html lang="en" className={`${nunito.variable} h-full`}>
      <body className="min-h-full flex flex-col">
        <title>Something went wrong · ambagan</title>
        <ErrorView home="/" digest={errorDigest(error)} onRetry={retry} />
      </body>
    </html>
  );
}
