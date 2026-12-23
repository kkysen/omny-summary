import type { Trip } from "./export.ts";
import { fareOn, fareRulesOn, isInWeek } from "./fares.ts";
import { type Cents, sum } from "./money.ts";
import {
  ALL_DATES,
  dateOf,
  type DateRange,
  daysBetween,
  isInRange,
  type LocalDate,
  type Period,
} from "./time.ts";

/** Rides that OMNY left out of the capped week that started after them. */
export interface UncountedRides {
  readonly kind: "uncounted";
  readonly rides: readonly Trip[];
  /** When the capped week started. */
  readonly weekStart: LocalDate;
}

/** A ride charged differently from its week's cap. */
export interface DifferentFare {
  readonly kind: "different fare";
  readonly ride: Trip;
  readonly expected: Cents;
  readonly weekStart: LocalDate;
}

export type WeeklyCapDifference = UncountedRides | DifferentFare;

export interface WeeklyCapCheck {
  readonly charged: Cents;
  /** For the same rides. */
  readonly expected: Cents;
  /** Without the free rides that wouldn't have been free. */
  readonly expectedWithoutFreeRides: Cents;
  readonly rides: number;
  /** Rides whose week may have started before the data does. */
  readonly uncheckedRides: number;
  /** Oldest first. */
  readonly differences: readonly WeeklyCapDifference[];
}

interface ExpectedFare {
  readonly ride: Trip;
  readonly expected: Cents;
}

/** Group by card, since OMNY caps each one separately. */
export function byCard<T extends Trip>(rides: readonly T[]): T[][] {
  return [...Map.groupBy(rides, (ride) => ride.card).values()];
}

/**
 * When each week that hit the weekly cap reached it, per card.
 * Each is a run of reduced fares, starting with a partial or free one.
 * There can be more than one partial fare in a run,
 * as when the cap rose from $34 to $35 in the middle of a week.
 */
export function capReachedDates(rides: readonly Trip[]): LocalDate[] {
  const dates: LocalDate[] = [];
  for (const cardRides of byCard(rides)) {
    let runStart: LocalDate | null = null;
    for (const ride of cardRides) {
      const date = dateOf(ride.time);
      if (ride.fare >= fareOn(date)) {
        runStart = null;
      } else if (runStart === null || daysBetween(runStart, date) >= 7) {
        runStart = date;
        dates.push(date);
      }
    }
  }
  return dates;
}

/**
 * The fares that OMNY's weekly cap should give one card's `rides`.
 * A week is 7 days, starting on the first ride after the last week,
 * except that weeks were Monday to Sunday until 2023-08-20.
 * With `skipIfNoLongerFree`, rides that were free but wouldn't have been are left out,
 * since they may have been taken only because they were free.
 */
function weeklyCapFares(
  rides: readonly Trip[],
  { skipIfNoLongerFree = false } = {},
): ExpectedFare[] {
  const fares: ExpectedFare[] = [];
  let first: LocalDate | null = null;
  let spent = 0;
  for (const ride of rides) {
    const date = dateOf(ride.time);
    const isNewWeek = first === null || !isInWeek(first, date);
    const rules = fareRulesOn(date);
    const cap = rules.weeklyCap ?? Infinity;
    const fare = Math.min(rules.fare, isNewWeek ? cap : cap - spent);
    if (skipIfNoLongerFree && ride.fare === 0 && fare > 0) {
      continue;
    }
    if (isNewWeek) {
      first = date;
      spent = 0;
    }
    spent += fare;
    fares.push({ ride, expected: fare });
  }
  return fares;
}

/** What `rides` should cost with the real fares and caps, and how many weeks reach the cap. */
export function realFares(
  rides: readonly Trip[],
  range: DateRange = ALL_DATES,
): { readonly fare: Cents; readonly weeksCapped: number } {
  const expected = byCard(rides).flatMap((cardRides) =>
    weeklyCapFares(cardRides).map(({ ride, expected }) => ({
      ...ride,
      fare: expected,
    })),
  );
  const inRange = expected.filter(({ time }) => isInRange(range, time));
  return {
    fare: sum(inRange.map(({ fare }) => fare)),
    weeksCapped: capReachedDates(inRange).length,
  };
}

/** The rides in the week that starts with the first of `rides`. */
function firstWeek(rides: readonly Trip[]): readonly Trip[] {
  const [first] = rides;
  if (!first) {
    return [];
  }
  const start = dateOf(first.time);
  const end = rides.findIndex((ride) => !isInWeek(start, dateOf(ride.time)));
  return end === -1 ? rides : rides.slice(0, end);
}

function matchesWeeklyCap(week: readonly Trip[]): boolean {
  return weeklyCapFares(week).every(
    ({ ride, expected }) => ride.fare === expected,
  );
}

/** If the fares in `week` are what the cap should give, and it was hit. */
function isCappedWeek(week: readonly Trip[]): boolean {
  const last = week.at(-1);
  return (
    last !== undefined &&
    last.fare < fareOn(dateOf(last.time)) &&
    matchesWeeklyCap(week)
  );
}

/** Drop the rides before the first week that matches, if they're close to the start of the data. */
function skipPartialWeek(
  rides: readonly Trip[],
  { start }: Period,
): readonly Trip[] {
  const firstChecked = rides.findIndex(
    (ride, i) =>
      daysBetween(dateOf(start), dateOf(ride.time)) >= 7 ||
      matchesWeeklyCap(firstWeek(rides.slice(i))),
  );
  return firstChecked === -1 ? [] : rides.slice(firstChecked);
}

function findDifferences(rides: readonly Trip[]): WeeklyCapDifference[] {
  const differences: WeeklyCapDifference[] = [];
  let rest = rides;
  while (rest[0]) {
    const week = firstWeek(rest);
    if (matchesWeeklyCap(week)) {
      rest = rest.slice(week.length);
      continue;
    }

    // See if the charges fit a capped week that started on a later ride.
    const skipped = week.findIndex(
      (_, i) => i > 0 && isCappedWeek(firstWeek(rest.slice(i))),
    );
    const cappedStart = rest[skipped];
    if (cappedStart) {
      differences.push({
        kind: "uncounted",
        rides: week.slice(0, skipped),
        weekStart: dateOf(cappedStart.time),
      });
      rest = rest.slice(skipped);
      continue;
    }

    const weekStart = dateOf(rest[0].time);
    for (const { ride, expected } of weeklyCapFares(week)) {
      if (ride.fare !== expected) {
        differences.push({ kind: "different fare", ride, expected, weekStart });
      }
    }
    rest = rest.slice(week.length);
  }
  return differences;
}

/** The part of `difference` in the range, if there is any. */
function limitDifference(
  difference: WeeklyCapDifference,
  range: DateRange,
): WeeklyCapDifference[] {
  switch (difference.kind) {
    case "uncounted": {
      const rides = difference.rides.filter(({ time }) =>
        isInRange(range, time),
      );
      return rides.length > 0 ? [{ ...difference, rides }] : [];
    }
    case "different fare":
      return isInRange(range, difference.ride.time) ? [difference] : [];
  }
}

function timeOf(difference: WeeklyCapDifference): string {
  switch (difference.kind) {
    case "uncounted":
      return difference.rides[0]?.time ?? "";
    case "different fare":
      return difference.ride.time;
  }
}

/**
 * Compare the fares charged to what the weekly cap should have given, per card.
 * Only the rides in `range` are reported,
 * but weeks can start before it or end after it, so `rides` and `periods` should be all of them.
 */
export function checkWeeklyCaps(
  rides: readonly Trip[],
  periods: readonly Period[],
  range: DateRange = ALL_DATES,
): WeeklyCapCheck {
  const countIn = (trips: readonly Trip[]) =>
    trips.filter(({ time }) => isInRange(range, time)).length;
  const expectedIn = (fares: readonly ExpectedFare[]) =>
    sum(
      fares
        .filter(({ ride }) => isInRange(range, ride.time))
        .map((fare) => fare.expected),
    );
  let charged = 0;
  let expected = 0;
  let expectedWithoutFreeRides = 0;
  let checkedRides = 0;
  let uncheckedRides = 0;
  const differences: WeeklyCapDifference[] = [];

  for (const cardRides of byCard(rides)) {
    for (const period of periods) {
      const inPeriod = cardRides.filter(
        ({ time }) => time >= period.start && time <= period.end,
      );
      const checked = skipPartialWeek(inPeriod, period);
      uncheckedRides += countIn(inPeriod) - countIn(checked);
      checkedRides += countIn(checked);
      charged += sum(
        checked
          .filter(({ time }) => isInRange(range, time))
          .map((ride) => ride.fare),
      );
      expected += expectedIn(weeklyCapFares(checked));
      expectedWithoutFreeRides += expectedIn(
        weeklyCapFares(checked, { skipIfNoLongerFree: true }),
      );
      differences.push(
        ...findDifferences(checked).flatMap((difference) =>
          limitDifference(difference, range),
        ),
      );
    }
  }

  return {
    charged,
    expected,
    expectedWithoutFreeRides,
    rides: checkedRides,
    uncheckedRides,
    differences: differences.sort((a, b) =>
      timeOf(a) < timeOf(b) ? -1 : timeOf(a) > timeOf(b) ? 1 : 0,
    ),
  };
}
