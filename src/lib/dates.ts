/** Display formats. Everything the app shows is in Asia/Manila time, regardless of the viewer's device. */

const TIMEZONE = "Asia/Manila";

const short = new Intl.DateTimeFormat("en-US", { timeZone: TIMEZONE, weekday: "short", month: "short", day: "numeric" });
const long = new Intl.DateTimeFormat("en-US", { timeZone: TIMEZONE, year: "numeric", month: "long", day: "numeric" });
const dateTime = new Intl.DateTimeFormat("en-US", {
  timeZone: TIMEZONE,
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

// Newer ICU versions put a narrow no-break space before AM/PM; keep output plain and predictable.
const plain = (text: string) => text.replace(/ /g, " ");

const hourInManila = new Intl.DateTimeFormat("en-US", { timeZone: TIMEZONE, hour: "numeric", hourCycle: "h23" });

/** "Good morning" / "Good afternoon" / "Good evening" by the hour in Manila. */
export function greeting(date: Date): string {
  const hour = Number(hourInManila.format(date));
  if (hour >= 5 && hour < 12) return "Good morning";
  if (hour >= 12 && hour < 17) return "Good afternoon";
  return "Good evening";
}

const inputParts = new Intl.DateTimeFormat("en-CA", {
  timeZone: TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** Local date-time string "YYYY-MM-DDTHH:mm", e.g. "2026-10-04T16:25", in Manila time. */
export function toLocalInputValue(date: Date): string {
  const part = (type: string) => inputParts.formatToParts(date).find((p) => p.type === type)!.value;
  return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}`;
}

const medium = new Intl.DateTimeFormat("en-US", { timeZone: TIMEZONE, year: "numeric", month: "short", day: "numeric" });
const shortDateTime = new Intl.DateTimeFormat("en-US", { timeZone: TIMEZONE, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** "Oct 10, 2026" */
export const formatMediumDate = (date: Date): string => plain(medium.format(date));

/** "Oct 10, 2:10 PM" */
export const formatShortDateTime = (date: Date): string => plain(shortDateTime.format(date));

/** "Sat, Oct 10" */
export const formatDate = (date: Date): string => plain(short.format(date));

const monthDay = new Intl.DateTimeFormat("en-US", { timeZone: TIMEZONE, month: "short", day: "numeric" });

/** "Oct 10" */
export const formatShortDate = (date: Date): string => plain(monthDay.format(date));

/** "October 10, 2026" */
export const formatLongDate = (date: Date): string => plain(long.format(date));

/** "Oct 10, 2026, 11:59 PM" */
export const formatDateTime = (date: Date): string => plain(dateTime.format(date));

/** "YYYY-MM-DD" to a Date at local midnight (never `new Date(str)`, which reads it as UTC). */
export function parseDateKey(key: string): Date | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!match) return undefined;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? undefined : date;
}

/** A Date's local calendar day as "YYYY-MM-DD" (the inverse of `parseDateKey`). */
export function toDateKey(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export type Meridiem = "AM" | "PM";
export interface TimeParts {
  hour: number; // 1-12
  minute: number; // 0-59
  meridiem: Meridiem;
}

/** "HH:mm" (24 h) to 12-hour parts: 00:30 is 12:30 AM, 12:05 is 12:05 PM. */
export function toTimeParts(time: string): TimeParts {
  const [h, m] = time.split(":").map(Number);
  return { hour: h % 12 === 0 ? 12 : h % 12, minute: m, meridiem: h >= 12 ? "PM" : "AM" };
}

/** 12-hour parts back to a zero-padded "HH:mm". */
export function fromTimeParts({ hour, minute, meridiem }: TimeParts): string {
  const h = (hour % 12) + (meridiem === "PM" ? 12 : 0);
  return `${String(h).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

/** How far back a reported payment date may be; the server refuses older ones. */
export const MAX_PAST_PAYMENT_DAYS = 180;
