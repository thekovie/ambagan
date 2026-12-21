import { Toast } from "@base-ui/react/toast";

/** One shared manager, so any client code can call `toast("Saved")` and the Toaster in the root layout shows it. */
export const toastManager = Toast.createToastManager();

/** A short confirmation. Fire it after the action resolves, never from an effect (rows unmount on revalidate). */
export const toast = (title: string): string => toastManager.add({ title });

/**
 * Wraps a server action used with `useActionState` so a confirmation toast shows once it resolves without an error.
 * The toast fires here, not from an effect: the row that submitted may unmount on revalidate.
 */
export function toastOnSuccess<S extends { error?: string }>(
  action: (prev: S, formData: FormData) => Promise<S>,
  message: string | ((next: S, formData: FormData) => string | null),
): (prev: S, formData: FormData) => Promise<S> {
  return async (prev, formData) => {
    const next = await action(prev, formData);
    const text = typeof message === "string" ? message : message(next, formData);
    if (!next.error && text) toast(text);
    return next;
  };
}
