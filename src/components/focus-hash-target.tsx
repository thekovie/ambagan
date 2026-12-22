"use client";

import { useEffect } from "react";

/** The page streams in after the browser has looked for the `#…` target, so focus it once it is here. */
export function FocusHashTarget() {
  useEffect(() => {
    const target = document.getElementById(location.hash.slice(1));
    // focus() scrolls to its own idea of "in view", which can leave the top of a tall card under the header.
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "start" });
  }, []);
  return null;
}
