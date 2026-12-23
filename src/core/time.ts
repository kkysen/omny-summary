/** A day as `YYYY-MM-DD`, so comparing strings compares days. */
export type LocalDate = string & { readonly LocalDate: unique symbol };

/**
 * A time in New York as `YYYY-MM-DD HH:MM:SS`, so comparing strings compares times.
 * There's no offset, so the two 1 AMs when daylight saving time ends are the same,
 * as in OMNY's newer exports.
 */
export type LocalTime = string & { readonly LocalTime: unique symbol };

export interface Period {
  readonly start: LocalTime;
  readonly end: LocalTime;
}

/** Both days are included. `null` is no limit. */
export interface DateRange {
  readonly from: LocalDate | null;
  readonly to: LocalDate | null;
}

export const ALL_DATES: DateRange = { from: null, to: null };

const MS_PER_DAY = 24 * 60 * 60 * 1000;

const NEW_YORK = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

/** Milliseconds since 1970 if `time` were in UTC. The computer's time zone doesn't matter. */
function asUtc(time: LocalDate | LocalTime): number {
  return Date.parse(`${time.slice(0, 10)}T${time.slice(11) || "00:00:00"}Z`);
}

/** Parse `YYYY-MM-DD HH:MM:SS`, or return `null` if it isn't a real time. */
export function parseLocalTime(text: string): LocalTime | null {
  if (!/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(text)) {
    return null;
  }
  const time = text as LocalTime;
  const ms = asUtc(time);
  // `Date` turns February 30 into March 2, so check that it's unchanged.
  const isReal =
    !Number.isNaN(ms) &&
    new Date(ms).toISOString().slice(0, 19).replace("T", " ") === text;
  return isReal ? time : null;
}

export function parseLocalDate(text: string): LocalDate | null {
  return parseLocalTime(`${text} 00:00:00`) && (text as LocalDate);
}

/** The time in New York at a number of milliseconds since 1970 in UTC. */
export function newYorkTime(ms: number): LocalTime {
  const parts: Partial<Record<Intl.DateTimeFormatPartTypes, string>> = {};
  for (const { type, value } of NEW_YORK.formatToParts(ms)) {
    parts[type] = value;
  }
  const { year, month, day, hour, minute, second } = parts;
  return `${year}-${month}-${day} ${hour}:${minute}:${second}` as LocalTime;
}

export function startOf(date: LocalDate): LocalTime {
  return `${date} 00:00:00` as LocalTime;
}

export function endOf(date: LocalDate): LocalTime {
  return `${date} 23:59:59` as LocalTime;
}

/** New York's offset from UTC when `date` starts, like `-04:00`. */
export function offsetAtStartOf(date: LocalDate): "-04:00" | "-05:00" {
  const summer = asUtc(date) + 4 * 60 * 60 * 1000;
  return newYorkTime(summer) === startOf(date) ? "-04:00" : "-05:00";
}

/**
 * Parse a trip's time, or return `null` if it isn't one.
 * Older exports have UTC times with an offset, like `2025-08-13T18:08:28+00:00`.
 * Newer ones have New York times without one, like `2025-08-13 14:08:28`.
 */
export function parseTripTime(text: string): LocalTime | null {
  const match = /^(.{10})T(.{8})(?:Z|([+-])(\d\d):(\d\d))$/.exec(text);
  if (!match) {
    return parseLocalTime(text);
  }
  const [, date, clock, sign, hours, minutes] = match;
  const time = parseLocalTime(`${date} ${clock}`);
  if (time === null) {
    return null;
  }
  const offsetMinutes = Number(hours ?? 0) * 60 + Number(minutes ?? 0);
  return newYorkTime(
    asUtc(time) - (sign === "-" ? -1 : 1) * offsetMinutes * 60 * 1000,
  );
}

export function dateOf(time: LocalTime): LocalDate {
  return time.slice(0, 10) as LocalDate;
}

export function isInRange({ from, to }: DateRange, time: LocalTime): boolean {
  const date = dateOf(time);
  return (from === null || date >= from) && (to === null || date <= to);
}

/** The part of `period` in the range, or `null` if there isn't any. */
export function limitPeriod(
  period: Period,
  { from, to }: DateRange,
): Period | null {
  const start = from
    ? later(period.start, `${from} 00:00:00` as LocalTime)
    : period.start;
  const end = to
    ? earlier(period.end, `${to} 23:59:59` as LocalTime)
    : period.end;
  return start <= end ? { start, end } : null;
}

/** How many days later `end` is than `start`. For times, this can have a fraction. */
export function daysBetween<T extends LocalDate | LocalTime>(
  start: T,
  end: T,
): number {
  return (asUtc(end) - asUtc(start)) / MS_PER_DAY;
}

export function addDays(date: LocalDate, days: number): LocalDate {
  return new Date(asUtc(date) + days * MS_PER_DAY)
    .toISOString()
    .slice(0, 10) as LocalDate;
}

/** Days since Monday, so 0 is Monday and 6 is Sunday. */
export function weekday(date: LocalDate): number {
  return (new Date(asUtc(date)).getUTCDay() + 6) % 7;
}

/** The first day of `date`'s week, where weeks start on `start`, counted like `weekday`. */
export function startOfWeek(date: LocalDate, start = 0): LocalDate {
  return addDays(date, -((weekday(date) - start + 7) % 7));
}

export function startOfMonth(date: LocalDate): LocalDate {
  return `${date.slice(0, 7)}-01` as LocalDate;
}

export function earlier(a: LocalTime, b: LocalTime): LocalTime {
  return a < b ? a : b;
}

export function later(a: LocalTime, b: LocalTime): LocalTime {
  return a > b ? a : b;
}
