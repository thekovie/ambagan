"use client";

import { Popover } from "@base-ui/react/popover";
import { CalendarDays } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { NativeSelect } from "@/components/ui/native-select";
import { fromTimeParts, type Meridiem, parseDateKey, toDateKey, toTimeParts } from "@/lib/dates";
import { cn } from "@/lib/utils";
import { manilaDateKey } from "@/server/billing/period";

// The device's own timezone on purpose: the calendar holds plain days (local midnight), not instants.
const shown = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric" });

interface DateFieldProps {
  id: string;
  /** "YYYY-MM-DD", or "" for none. */
  value: string;
  onChange: (value: string) => void;
  /** Earliest / latest pickable day, "YYYY-MM-DD". */
  min?: string;
  max?: string;
  /** One earlier day that stays pickable, e.g. the past due date an ambag already has (the server keeps it, refuses the days after it). */
  allow?: string;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
  className?: string;
}

/** A button that opens a calendar, in place of the browser's date input (which sizes itself differently on iOS). */
export function DateField({ id, value, onChange, min, max, allow, className, ...aria }: DateFieldProps) {
  const [open, setOpen] = useState(false);
  const selected = parseDateKey(value);
  const today = manilaDateKey(new Date());
  const minDate = min ? parseDateKey(min) : undefined;
  const maxDate = max ? parseDateKey(max) : undefined;
  const allowDate = allow && min && allow < min ? parseDateKey(allow) : undefined;
  const todayAllowed = (!min || today >= min) && (!max || today <= max);
  const pick = (key: string) => {
    onChange(key);
    setOpen(false);
  };

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        id={id}
        {...aria}
        className={cn(
          "flex h-12 w-full min-w-0 items-center gap-3 rounded-xl border-2 border-input bg-card px-4 text-left text-base font-medium outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20",
          className,
        )}
      >
        <CalendarDays className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className={cn("truncate", !selected && "font-normal text-muted-foreground")}>{selected ? shown.format(selected) : "Pick a date"}</span>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="start" sideOffset={8} collisionPadding={{ top: 76, left: 12, right: 12, bottom: 96 }} className="z-40">
          <Popover.Popup
            aria-label="Choose a date"
            className={cn(
              "sheet max-h-[var(--available-height)] w-[min(21rem,calc(100vw-1.5rem))] overflow-y-auto overscroll-contain p-3 outline-none",
              "origin-top transition-[opacity,scale] duration-200 ease-out-expo motion-reduce:transition-none",
              "data-[starting-style]:scale-95 data-[starting-style]:opacity-0 data-[ending-style]:scale-95 data-[ending-style]:opacity-0",
            )}
          >
            <Calendar
              mode="single"
              required
              autoFocus
              selected={selected}
              defaultMonth={selected ?? minDate ?? maxDate}
              startMonth={allowDate ?? minDate}
              endMonth={maxDate}
              onSelect={(date) => pick(toDateKey(date))}
              disabled={[
                ...(minDate ? [{ before: allowDate ?? minDate }] : []),
                ...(minDate && allowDate ? [{ after: allowDate, before: minDate }] : []),
                ...(maxDate ? [{ after: maxDate }] : []),
              ]}
            />
            <Button type="button" variant="outline" size="sm" className="mt-2 w-full" disabled={!todayAllowed} onClick={() => pick(today)}>
              Today
            </Button>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

const HOURS = Array.from({ length: 12 }, (_, i) => i + 1);
const MINUTES = Array.from({ length: 60 }, (_, i) => i);
const pad = (n: number) => String(n).padStart(2, "0");

interface DateTimeFieldProps extends Omit<DateFieldProps, "value" | "onChange" | "className"> {
  /** "YYYY-MM-DDTHH:mm" */
  value: string;
  onChange: (value: string) => void;
  /** Posted under this name as "YYYY-MM-DDTHH:mm". */
  name: string;
}

/** DateField plus hour, minute and AM/PM selects, posting one "YYYY-MM-DDTHH:mm" value. */
export function DateTimeField({ name, value, onChange, ...dateProps }: DateTimeFieldProps) {
  const date = value.slice(0, 10);
  const parts = toTimeParts(value.slice(11, 16) || "12:00");
  const setTime = (patch: Partial<typeof parts>) => onChange(`${date || manilaDateKey(new Date())}T${fromTimeParts({ ...parts, ...patch })}`);
  const label = `${dateProps.id}-time`;

  return (
    <div className="flex flex-col gap-2">
      <input type="hidden" name={name} value={value} />
      <DateField {...dateProps} value={date} onChange={(next) => onChange(`${next}T${fromTimeParts(parts)}`)} />
      <div className="grid grid-cols-[1fr_auto_1fr_1fr] items-center gap-2" role="group" aria-label="Time">
        <NativeSelect aria-label="Hour" id={`${label}-hour`} value={parts.hour} onChange={(e) => setTime({ hour: Number(e.target.value) })}>
          {HOURS.map((h) => (
            <option key={h} value={h}>
              {h}
            </option>
          ))}
        </NativeSelect>
        <span aria-hidden="true" className="font-bold">
          :
        </span>
        <NativeSelect aria-label="Minute" value={parts.minute} onChange={(e) => setTime({ minute: Number(e.target.value) })}>
          {MINUTES.map((m) => (
            <option key={m} value={m}>
              {pad(m)}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect aria-label="AM or PM" value={parts.meridiem} onChange={(e) => setTime({ meridiem: e.target.value as Meridiem })}>
          <option value="AM">AM</option>
          <option value="PM">PM</option>
        </NativeSelect>
      </div>
    </div>
  );
}
