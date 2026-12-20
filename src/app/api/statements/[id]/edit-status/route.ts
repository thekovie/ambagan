import { getSessionUser } from "@/server/auth/session";
import { getStatementForUser } from "@/server/billing/statements";
import { editStatusFor } from "@/server/bills";
import { getDb } from "@/server/db/client";

const NO_STORE = { "Cache-Control": "private, no-store" };

/** Whether the signed-in member's ambag is being edited right now, and what is owed. Ownership is part of the lookup. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return new Response("Unauthorized", { status: 401, headers: NO_STORE });

  const { id } = await params;
  const db = getDb();
  const statement = getStatementForUser(db, user.id, id);
  if (!statement) return new Response("Not found", { status: 404, headers: NO_STORE });
  return Response.json(editStatusFor(db, statement), { headers: NO_STORE });
}
