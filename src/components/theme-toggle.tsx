"use client";

import { useSyncExternalStore } from "react";
import { THEME_COLOR } from "@/lib/theme-color";

function subscribe(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => observer.disconnect();
}

const isDark = () => document.documentElement.classList.contains("dark");

/** The current theme and a way to flip it. The server snapshot is "light", so the first render matches the HTML. */
export function useDarkMode(): { dark: boolean; toggle: () => void } {
  const dark = useSyncExternalStore(subscribe, isDark, () => false);

  function toggle() {
    const next = !dark;
    document.documentElement.classList.toggle("dark", next);
    document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => meta.setAttribute("content", next ? THEME_COLOR.dark : THEME_COLOR.light));
    try {
      localStorage.setItem("theme", next ? "dark" : "light");
    } catch {
      // Storage can be unavailable (private mode); the class change still applies for this visit.
    }
  }

  return { dark, toggle };
}
