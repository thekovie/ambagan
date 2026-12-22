import { startTransition, type FormEvent } from "react";

/**
 * Submits to a `useActionState` action without React's automatic form reset, so what was typed (radios and selects
 * included) is still there after an error. `prepare` can fill in fields at the moment of sending.
 */
export function keepValues(submit: (formData: FormData) => void, prepare?: (formData: FormData) => void) {
  return (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    prepare?.(formData);
    startTransition(() => submit(formData));
  };
}
