"use client"

import { ChevronLeft, ChevronRight } from "lucide-react"
import { DayPicker } from "react-day-picker"
import { cn } from "cn"

/** react-day-picker styled to the app: 44 px day cells, soft capsule selection, Sunday-first weeks. */
function Calendar({ className, classNames, ...props }: React.ComponentProps<typeof DayPicker>) {
  return (
    <DayPicker
      weekStartsOn={0}
      className={cn("p-1", className)}
      classNames={{
        root: "w-full",
        months: "relative flex flex-col",
        month: "flex flex-col gap-2",
        month_caption: "flex h-11 items-center justify-center font-display text-base font-bold",
        nav: "absolute inset-x-0 top-0 flex h-11 items-center justify-between",
        button_previous: "grid size-11 place-items-center rounded-full transition-colors hover:bg-secondary disabled:opacity-30",
        button_next: "grid size-11 place-items-center rounded-full transition-colors hover:bg-secondary disabled:opacity-30",
        month_grid: "w-full table-fixed border-collapse",
        weekday: "h-8 text-xs font-semibold text-muted-foreground",
        day: "p-0 text-center",
        day_button:
          "mx-auto grid size-11 place-items-center rounded-full text-sm font-semibold transition-colors outline-none hover:bg-secondary focus-visible:ring-3 focus-visible:ring-ring/60",
        selected: "[&>button]:bg-primary [&>button]:text-primary-foreground [&>button:hover]:bg-primary",
        today: "[&>button]:underline [&>button]:underline-offset-4",
        outside: "opacity-40",
        disabled: "opacity-30 [&>button]:pointer-events-none",
        hidden: "invisible",
        ...classNames,
      }}
      components={{
        Chevron: ({ orientation, className: c }) =>
          orientation === "left" ? <ChevronLeft className={cn("size-5", c)} aria-hidden="true" /> : <ChevronRight className={cn("size-5", c)} aria-hidden="true" />,
      }}
      {...props}
    />
  )
}

export { Calendar }
