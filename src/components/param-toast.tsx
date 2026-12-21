"use client";

import { useEffect, useRef } from "react";
import { toast } from "@/lib/toast";

/**
 * A server redirect leaves `?param=1` on the URL. Show its message once as a toast and drop the param, so a refresh
 * or a shared link doesn't repeat it. Any guidance that must stay is rendered inline by the page on this first view.
 */
export function ParamToast({ param, message }: { param: string; message: string }) {
  const fired = useRef(false);
  useEffect(() => {
    if (fired.current) return;
    fired.current = true;
    toast(message);
    const url = new URL(window.location.href);
    url.searchParams.delete(param);
    window.history.replaceState(null, "", url);
  }, [param, message]);
  return null;
}
