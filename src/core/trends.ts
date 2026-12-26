import { capCalendar, datesIn } from "./cap-calendar.ts";
import type { Trip } from "./export.ts";
import { type Cents, sum } from "./money.ts";
import { dayOf } from "./ride-times.ts";
import { isTransfer, type Summary, uncappedFareOf } from "./summary.ts";
import {
  addDays,
  dateOf,
  type LocalDate,
  type LocalTime,
  type Period,
  startOfWeek,
} from "./time.ts";
import { capReachedRides } from "./weekly-cap.ts";

export type TrendUnit = "year" | "month" | "week" | "day";

/** The day that weeks start on, where 0 is Monday and 6 is Sunday, or `cap` for the weeks that OMNY counted. */
export type WeekStart = number | "cap";

/** One year, month, week, or day of a summary. */
export interface TrendPoint {
  /** `YYYY`, `YYYY-MM`, or the day, or the week's first one, as `YYYY-MM-DD`. */
  readonly name: string;
  /** How many of its days there's data for. With 0, there's no data, not no rides. */
  readonly days: number;
  /** If there's no data for some of its days. */
  readonly isPartial: boolean;
  readonly trips: number;
  /** Subway and bus trips without transfers, as in `Summary`. */
  readonly rides: number;
  readonly subwayRides: number;
  readonly busRides: number;
  readonly transfers: number;
  /** For every trip. */
  readonly totalFare: Cents;
  /** For only `rides`. */
  readonly rideFare: Cents;
  readonly fareCapSaved: Cents;
  /** Counted when the cap was reached, not when the week started. */
  readonly weeksCapped: number;
}

/** The name of the point that `date` is in. */
function pointOf(
  date: LocalDate,
  unit: Exclude<TrendUnit, "day">,
  weekStart: number,
): string {
  switch (unit) {
    case "year":
      return date.slice(0, 4);
    case "month":
      return date.slice(0, 7);
    case "week":
      return startOfWeek(date, weekStart);
  }
}

/** Every date there's data for, in order. */
export function coveredDates(periods: readonly Period[]): Set<LocalDate> {
  const dates = new Set<LocalDate>();
  for (const { start, end } of periods) {
    const last = dateOf(end);
    for (let date = dateOf(start); date <= last; date = addDays(date, 1)) {
      dates.add(date);
    }
  }
  return dates;
}

/** Each date in every point from the first to the last with data. */
function allDates(
  periods: readonly Period[],
  nameOf: (date: LocalDate) => string,
): LocalDate[] {
  const first = periods[0];
  const last = periods.at(-1);
  if (!first || !last) {
    return [];
  }
  const lastName = nameOf(dateOf(last.end));
  const firstName = nameOf(dateOf(first.start));
  const start = `${firstName}${"-01-01".slice(firstName.length - 4)}`;
  const dates: LocalDate[] = [];
  for (
    let date = start as LocalDate;
    nameOf(date) <= lastName;
    date = addDays(date, 1)
  ) {
    dates.push(date);
  }
  return dates;
}

interface Calendar {
  /** In order. */
  readonly spans: readonly Pick<TrendPoint, "name" | "days" | "isPartial">[];
  /** The name of the point that `time` is in. */
  readonly nameOf: (time: LocalTime) => string;
}

/** Points that are each made of whole dates, from midnight. */
function dateCalendar(
  dates: readonly LocalDate[],
  covered: ReadonlySet<LocalDate>,
  nameOf: (date: LocalDate) => string,
): Calendar {
  return {
    spans: [...Map.groupBy(dates, nameOf)].map(([name, dates]) => {
      const days = dates.filter((date) => covered.has(date)).length;
      return { name, days, isPartial: days < dates.length };
    }),
    nameOf: (time) => nameOf(dateOf(time)),
  };
}

/**
 * Each day, which starts at the hour `dayStart` and ends at the same one on the next date.
 * One with data for only one of those dates is partial,
 * but if that's only its end, it needs a trip to count at all.
 */
function dayCalendar(
  { trips }: Summary,
  covered: ReadonlySet<LocalDate>,
  dayStart: number,
): Calendar {
  const nameOf = (time: LocalTime) => dayOf(time, dayStart);
  const withData = new Set([
    ...trips.map(({ time }) => nameOf(time)),
    ...covered,
  ]);
  const sorted = [...withData].sort();
  const [start] = sorted;
  const end = sorted.at(-1);
  const dates = start && end ? datesIn({ start, end }) : [];
  return {
    spans: dates.map((date) => ({
      name: date,
      days: withData.has(date) ? 1 : 0,
      isPartial:
        !covered.has(date) || (dayStart > 0 && !covered.has(addDays(date, 1))),
    })),
    nameOf,
  };
}

function capWeekCalendar(
  summary: Summary,
  covered: ReadonlySet<LocalDate>,
): Calendar {
  const names = new Map<LocalDate, LocalDate>();
  for (const span of capCalendar(summary, covered)) {
    for (const date of datesIn(span)) {
      names.set(date, span.start);
    }
  }
  return dateCalendar(
    [...names.keys()],
    covered,
    // The dates that aren't in any have nothing to count.
    (date) => names.get(date) ?? "",
  );
}

function calendar(
  summary: Summary,
  unit: TrendUnit,
  weekStart: WeekStart,
  dayStart: number,
): Calendar {
  const covered = coveredDates(summary.periods);
  if (unit === "day") {
    return dayCalendar(summary, covered, dayStart);
  }
  if (unit === "week" && weekStart === "cap") {
    return capWeekCalendar(summary, covered);
  }
  const nameOf = (date: LocalDate) =>
    pointOf(date, unit, weekStart === "cap" ? 0 : weekStart);
  return dateCalendar(allDates(summary.periods, nameOf), covered, nameOf);
}

/**
 * Oldest first, including the ones in between that have no data.
 * With `cap`, some weeks are shorter, since they're between the ones that OMNY counted.
 * `dayStart` is the hour that each day starts at, only for days, so the others are the same as OMNY's.
 */
export function trends(
  summary: Summary,
  unit: TrendUnit,
  weekStart: WeekStart = 0,
  dayStart = 0,
): TrendPoint[] {
  const { spans, nameOf } = calendar(summary, unit, weekStart, dayStart);
  const group = (trips: readonly Trip[]) =>
    Map.groupBy(trips, ({ time }) => nameOf(time));
  const tripsByName = group(summary.trips);
  const ridesByName = group(summary.rides);
  const capped = group(capReachedRides(summary.rides));

  return spans.map(({ name, days, isPartial }) => {
    const trips = tripsByName.get(name) ?? [];
    const rides = ridesByName.get(name) ?? [];
    const rideFare = sum(rides.map((ride) => ride.fare));
    const countMode = (mode: string) =>
      rides.filter((ride) => ride.mode === mode).length;
    return {
      name,
      days,
      isPartial,
      trips: trips.length,
      rides: rides.length,
      subwayRides: countMode("Subway"),
      busRides: countMode("Bus"),
      transfers: trips.filter(isTransfer).length,
      totalFare: sum(trips.map((trip) => trip.fare)),
      rideFare,
      fareCapSaved: uncappedFareOf(rides) - rideFare,
      weeksCapped: capped.get(name)?.length ?? 0,
    };
  });
}
