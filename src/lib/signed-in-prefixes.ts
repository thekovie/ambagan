/** Areas that need a session. The proxy redirects on these; `safeNext` only lets people return to them. */
export const SIGNED_IN_PREFIXES = ["/dashboard", "/statements", "/payments", "/pay", "/settings", "/admin", "/guide"] as const;
