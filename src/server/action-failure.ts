import "server-only";
import { unstable_rethrow } from "next/navigation";
import { FAILED_MESSAGE } from "@/lib/action-messages";


/**
 * For the catch block of a server action: a redirect or not-found must still navigate (rethrown), anything else is
 * logged and handed back as a message, so the page keeps its form instead of falling into the error page.
 */
export function actionFailure(action: string, error: unknown): { error: string } {
  unstable_rethrow(error);
  console.error(`Server action ${action} failed`, error instanceof Error ? error.message : error);
  return { error: FAILED_MESSAGE };
}
