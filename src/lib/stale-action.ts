"use client";

import { unstable_isUnrecognizedActionError, unstable_rethrow } from "next/navigation";
import { FAILED_MESSAGE, STALE_MESSAGE } from "./action-messages";

/**
 * Wraps a form's server action so that it can't throw into the error page. A page left open across a deploy calls an
 * action the new server no longer knows: it says so and reloads itself. Anything else thrown (the network, a crash)
 * becomes `failed` (default: the shared "went wrong" message), so the form and what was typed stay on screen. A redirect (the success path) still navigates.
 */
export function guardAction<S extends { error?: string }>(
  submit: (prev: S, formData: FormData) => Promise<S>,
  failed: (error: unknown) => S = () => ({ error: FAILED_MESSAGE }) as S,
): (prev: S, formData: FormData) => Promise<S> {
  return async (prev, formData) => {
    try {
      return await submit(prev, formData);
    } catch (e) {
      unstable_rethrow(e);
      if (!unstable_isUnrecognizedActionError(e)) return failed(e);
      setTimeout(() => location.reload(), 600);
      return { ...prev, error: STALE_MESSAGE };
    }
  };
}
