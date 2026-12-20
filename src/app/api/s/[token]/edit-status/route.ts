import { getDb } from "@/server/db/client";
import { editStatusFor } from "@/server/bills";
import { requireShareAccess } from "@/server/share/access";

const NO_STORE = { "Cache-Control": "private, no-store", "Referrer-Policy": "same-origin", "X-Robots-Tag": "noindex" };

/** Whether this person's ambag is being edited right now, and what is owed, for a page left open on a private link. */
export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const access = await requireShareAccess(token);
  if (!access.ok) return new Response(access.limited ? "Too many requests" : "Not found", { status: access.limited ? 429 : 404, headers: NO_STORE });
  return Response.json(editStatusFor(getDb(), access.statement), { headers: NO_STORE });
}
