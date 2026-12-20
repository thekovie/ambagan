import { getDb } from "@/server/db/client";
import { listMethodsForStatement } from "@/server/payments/methods";
import { qrResponse } from "@/server/payments/qr-response";
import { requireShareAccess } from "@/server/share/access";

const NO_STORE = { "Cache-Control": "private, no-store", "Referrer-Policy": "same-origin", "X-Robots-Tag": "noindex" };

/**
 * A payment method's QR image for someone holding a private link. The link is checked on every request (and a
 * flood of bad ones is turned away), and only methods allowed for this share and switched on are served, exactly as for signed-in members.
 */
export async function GET(request: Request, { params }: { params: Promise<{ token: string; methodId: string }> }) {
  const { token, methodId } = await params;
  const access = await requireShareAccess(token);
  if (!access.ok) return new Response(access.limited ? "Too many requests" : "Not found", { status: access.limited ? 429 : 404, headers: NO_STORE });

  // Only the methods the admin allowed for this ambag (and that are switched on) are served.
  const method = listMethodsForStatement(getDb(), access.statement).find((m) => m.id === methodId);
  if (!method?.qrFile || !method.qrMime) return new Response("Not found", { status: 404, headers: NO_STORE });

  const response = qrResponse(request, { file: method.qrFile, mime: method.qrMime, label: method.label });
  for (const [key, value] of Object.entries(NO_STORE)) response.headers.set(key, value);
  return response;
}
