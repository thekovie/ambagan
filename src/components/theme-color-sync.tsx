"use client";

import { useEffect } from "react";
import { THEME_COLOR } from "@/lib/theme-color";

/**
 * Keeps the browser bar on a manually chosen theme. Next re-adds the media-query theme-color metas on hydration and
 * navigation, so watch both the theme class and <head> and re-apply. No stored choice = the metas follow the OS.
 */
export function ThemeColorSync() {
  useEffect(() => {
    const apply = () => {
      let stored: string | null = null;
      try {
        stored = localStorage.getItem("theme");
      } catch {
        return;
      }
      if (!stored) return;
      const color = document.documentElement.classList.contains("dark") ? THEME_COLOR.dark : THEME_COLOR.light;
      // Only write on a difference: the observer watches `content`, so an unconditional write would loop.
      document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => {
        if (meta.getAttribute("content") !== color) meta.setAttribute("content", color);
      });
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    observer.observe(document.head, { childList: true, subtree: true, attributes: true, attributeFilter: ["content"] });
    return () => observer.disconnect();
  }, []);
  return null;
}
