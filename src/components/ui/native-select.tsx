"use client"

import * as React from "react"
import { ChevronDown } from "lucide-react"
import { cn } from "cn"

/** The platform's own <select> (best on phones), styled to match Input. */
function NativeSelect({ className, children, ...props }: React.ComponentProps<"select">) {
  const ref = React.useRef<HTMLSelectElement>(null)
  const value = props.value
  // React resets a form after its action runs; form.reset() puts a controlled <select> back on its first-render
  // option while React's state still holds the picked one, so re-apply the controlled value after the reset.
  React.useEffect(() => {
    const select = ref.current
    const form = select?.form
    if (!select || !form || value === undefined) return
    const onReset = () => setTimeout(() => { select.value = String(value) })
    form.addEventListener("reset", onReset)
    return () => form.removeEventListener("reset", onReset)
  }, [value])
  return (
    <div className="relative">
      <select
        ref={ref}
        data-slot="native-select"
        className={cn(
          "h-12 w-full appearance-none rounded-xl border-2 border-input bg-card px-4 pr-11 text-base font-medium outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive",
          className
        )}
        {...props}
      >
        {children}
      </select>
      <ChevronDown
        className="pointer-events-none absolute top-1/2 right-4 size-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden="true"
      />
    </div>
  )
}

export { NativeSelect }
