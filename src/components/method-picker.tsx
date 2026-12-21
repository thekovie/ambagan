import { Check, Plus } from "lucide-react";
import Link from "next/link";
import { useId } from "react";

export interface PickableMethod {
  id: string;
  label: string;
}

interface MethodPickerProps {
  methods: PickableMethod[];
  ticked: string[];
  onChange: (ticked: string[]) => void;
}

/** "How can they pay you back?": which of the admin's payment methods members may use for this ambag or plan. */
export function MethodPicker({ methods, ticked, onChange }: MethodPickerProps) {
  const hintId = useId();
  if (methods.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        You haven&apos;t switched on a payment method yet, so there&apos;s nowhere to pay.{" "}
        <Link href="/admin/settings" className="font-semibold text-foreground underline underline-offset-4">
          Add one in Settings
        </Link>
        .
      </p>
    );
  }
  const toggle = (id: string, on: boolean) => onChange(on ? [...ticked, id] : ticked.filter((t) => t !== id));
  return (
    <fieldset className="flex flex-col gap-2" aria-describedby={hintId}>
      <legend className="mb-1 text-sm font-semibold">How can they pay you back?</legend>
      <div className="flex flex-wrap gap-2">
        {methods.map((method) => (
          <label key={method.id} className="relative">
            <input type="checkbox" value={method.id} checked={ticked.includes(method.id)} onChange={(e) => toggle(method.id, e.target.checked)} className="peer sr-only" />
            <span className="flex min-h-11 cursor-pointer items-center rounded-full border-2 border-input px-4 text-sm font-bold transition-[color,background-color,border-color,scale] active:scale-[0.98] peer-checked:border-st-ink peer-checked:bg-st-lilac peer-checked:text-st-ink peer-focus-visible:outline-3 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring">
              {ticked.includes(method.id) ? (
                <Check className="mr-1.5 size-4" aria-hidden="true" />
              ) : (
                <Plus className="mr-1.5 size-4 text-muted-foreground" aria-hidden="true" />
              )}
              {method.label}
            </span>
          </label>
        ))}
      </div>
      {ticked.length === 0 ? (
        <p id={hintId} role="alert" className="text-sm font-semibold text-destructive">
          Pick at least one.
        </p>
      ) : (
        <p id={hintId} className="text-sm text-muted-foreground">
          Friends only see, and can only send to, the ones you pick.
        </p>
      )}
    </fieldset>
  );
}
