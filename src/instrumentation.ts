export async function register(): Promise<void> {
  // Node only (the edge runtime has no SQLite), and never while `next build` is collecting pages.
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NEXT_PHASE === "phase-production-build") return;
  // Node-only code lives in its own file so the edge bundle never sees process.exit / process.on.
  await import("./instrumentation-node");
}

/**
 * Logs every uncaught render, action and route error so the digest on an error page can be found in the server log.
 * Runtime-agnostic: console only. Deliberately never logs `request.path` (it carries `/s/<token>`, `/invite/<token>`
 * and `?token=`), headers or a body; `routePath` is the route pattern, not the address.
 */
export function onRequestError(
  err: unknown,
  request: { method: string },
  context: { routePath: string; routeType: string },
): void {
  const digest = typeof err === "object" && err !== null && "digest" in err ? String(err.digest) : "-";
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[request-error] ${digest} ${request.method} ${context.routePath} ${context.routeType} ${message}`, err instanceof Error ? (err.stack ?? "") : "");
}
