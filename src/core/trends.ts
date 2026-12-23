import type { Trip } from "./export.ts";
import { type Cents, sum } from "./money.ts";
import { isTransfer, type Summary, uncappedFareOf } from "./summary.ts";
import {
  addDays,
  dateOf,
  type LocalDate,
  type Period,
  startOfWeek,
} from "./time.ts";
import { capReachedDates } from "./weekly-cap.ts";

export type TrendUnit = "year" | "month" | "week";

/** One year, month, or week of a summary. */
export interface TrendPoint {
  /** `YYYY`, `YYYY-MM`, or the week's first day as `YYYY-MM-DD`. */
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
function pointOf(date: LocalDate, unit: TrendUnit, weekStart: number): string {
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

/**
 * Oldest first, including the ones in between that have no data.
 * Weeks start on `weekStart`, where 0 is Monday and 6 is Sunday.
 */
export function trends(
  summary: Summary,
  unit: TrendUnit,
  weekStart = 0,
): TrendPoint[] {
  const nameOf = (date: LocalDate) => pointOf(date, unit, weekStart);
  const group = (trips: readonly Trip[]) =>
    Map.groupBy(trips, ({ time }) => nameOf(dateOf(time)));
  const tripsByName = group(summary.trips);
  const ridesByName = group(summary.rides);
  const covered = coveredDates(summary.periods);
  const capped = Map.groupBy(capReachedDates(summary.rides), nameOf);

  return [...Map.groupBy(allDates(summary.periods, nameOf), nameOf)].map(
    ([name, dates]) => {
      const trips = tripsByName.get(name) ?? [];
      const rides = ridesByName.get(name) ?? [];
      const days = dates.filter((date) => covered.has(date)).length;
      const rideFare = sum(rides.map((ride) => ride.fare));
      const countMode = (mode: string) =>
        rides.filter((ride) => ride.mode === mode).length;
      return {
        name,
        days,
        isPartial: days < dates.length,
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
    },
  );
}
