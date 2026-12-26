import type { Trip } from "./export.ts";
import {
  fareFor,
  fareRulesFor,
  fareRulesOn,
  isInWeek,
  lastDayOfWeek,
} from "./fares.ts";
import { type Cents, sum } from "./money.ts";
import {
  ALL_DATES,
  dateOf,
  type DateRange,
  daysBetween,
  isInRange,
  later,
  type LocalDate,
  type LocalTime,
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

/**
 * Group by card, since OMNY caps each one separately.
 * If a card changed to or from half fares, those have a cap of their own too.
 */
export function byCard<T extends Trip>(rides: readonly T[]): T[][] {
  return [
    ...Map.groupBy(
      rides,
      ({ card, isHalfFare }) => `${isHalfFare ? "half" : "full"} ${card}`,
    ).values(),
  ];
}

/**
 * When each week that hit the weekly cap reached it, per card.
 * Each is a run of reduced fares, starting with a partial or free one.
 * There can be more than one partial fare in a run,
 * as when the cap rose from $34 to $35 in the middle of a week.
 */
export function capReachedRides(rides: readonly Trip[]): Trip[] {
  const reached: Trip[] = [];
  for (const cardRides of byCard(rides)) {
    let runStart: LocalDate | null = null;
    for (const ride of cardRides) {
      const date = dateOf(ride.time);
      if (ride.fare >= fareFor(ride)) {
        runStart = null;
      } else if (runStart === null || daysBetween(runStart, date) >= 7) {
        runStart = date;
        reached.push(ride);
      }
    }
  }
  return reached;
}

/** The dates of `capReachedRides`. */
export function capReachedDates(rides: readonly Trip[]): LocalDate[] {
  return capReachedRides(rides).map(({ time }) => dateOf(time));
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
    const rules = fareRulesFor(ride);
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
    last !== undefined && last.fare < fareFor(last) && matchesWeeklyCap(week)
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

interface Week {
  readonly rides: readonly Trip[];
  /** When the capped week after it started, if OMNY left these rides out of it. */
  readonly countedFrom: LocalDate | null;
}

/** Split one card's rides into weeks, starting where OMNY's charges say that they did. */
function splitWeeks(rides: readonly Trip[]): Week[] {
  const weeks: Week[] = [];
  let rest = rides;
  while (rest[0]) {
    let week = firstWeek(rest);
    let countedFrom: LocalDate | null = null;
    if (!matchesWeeklyCap(week)) {
      // See if the charges fit a capped week that started on a later ride.
      const skipped = week.findIndex(
        (_, i) => i > 0 && isCappedWeek(firstWeek(rest.slice(i))),
      );
      const cappedStart = rest[skipped];
      if (cappedStart) {
        week = week.slice(0, skipped);
        countedFrom = dateOf(cappedStart.time);
      }
    }
    weeks.push({ rides: week, countedFrom });
    rest = rest.slice(week.length);
  }
  return weeks;
}

function findDifferences(rides: readonly Trip[]): WeeklyCapDifference[] {
  return splitWeeks(rides).flatMap(
    ({ rides: week, countedFrom }): WeeklyCapDifference[] => {
      const [first] = week;
      if (!first) {
        return [];
      }
      if (countedFrom !== null) {
        return [{ kind: "uncounted", rides: week, weekStart: countedFrom }];
      }
      const weekStart = dateOf(first.time);
      return weeklyCapFares(week)
        .filter(({ ride, expected }) => ride.fare !== expected)
        .map(({ ride, expected }) => ({
          kind: "different fare",
          ride,
          expected,
          weekStart,
        }));
    },
  );
}

/** A card's progress toward the cap in a week that isn't over. */
export interface CurrentWeek {
  /** Its transit account number, so only show the end of it. */
  readonly card: string;
  readonly start: LocalDate;
  /** The last day of the week. */
  readonly end: LocalDate;
  readonly rides: number;
  readonly spent: Cents;
  readonly cap: Cents;
  /** How many more rides cost something before they're free. The last can be for less than the full fare. */
  readonly ridesUntilFree: number;
}

/** Each card's week in progress at `asOf`, for cards that have one. `periods` is what's covered. */
export function currentWeeks(
  rides: readonly Trip[],
  periods: readonly Period[],
  asOf: LocalTime,
): CurrentWeek[] {
  const period = periods.findLast(({ start }) => start <= asOf);
  if (!period) {
    return [];
  }
  const lastRides = new Map(
    rides.filter(({ time }) => time <= asOf).map((ride) => [ride.card, ride]),
  );
  return byCard(rides).flatMap((cardRides) => {
    const inPeriod = cardRides.filter(
      ({ time }) => time >= period.start && time <= asOf,
    );
    const checked = skipPartialWeek(inPeriod, period);
    const week = splitWeeks(checked.length > 0 ? checked : inPeriod).at(-1);
    const first = week?.rides[0];
    const last = week?.rides.at(-1);
    // If the card changed to or from half fares, the week before that doesn't matter anymore.
    if (!week || !first || !last || last !== lastRides.get(last.card)) {
      return [];
    }
    const start = dateOf(first.time);
    const { weeklyCap: cap, fare } = fareRulesFor(last);
    if (cap === null || !isInWeek(start, dateOf(asOf))) {
      return [];
    }
    const spent = sum(week.rides.map((ride) => ride.fare));
    return [
      {
        card: first.card,
        start,
        end: lastDayOfWeek(start),
        rides: week.rides.length,
        spent,
        cap,
        ridesUntilFree: Math.ceil(Math.max(0, cap - spent) / fare),
      },
    ];
  });
}

/** One card's week for the cap, as OMNY charged it. */
export interface CapWeek {
  /** Its transit account number, so only show the end of it. */
  readonly card: string;
  /** The first ride's time. */
  readonly first: LocalTime;
  /** The last day of the week. */
  readonly end: LocalDate;
  /** If the data ends before the week does, such as when it isn't over. */
  readonly isPartial: boolean;
  /** When the ride that reached the cap was, or `null` if none did. */
  readonly reached: LocalTime | null;
  /** If OMNY left these rides out of the capped week after them, when that started. */
  readonly countedFrom: LocalDate | null;
  readonly rides: number;
  readonly freeRides: number;
  readonly paid: Cents;
  readonly saved: Cents;
}

export interface CappedWeek extends CapWeek {
  readonly reached: LocalTime;
}

/**
 * Every week since there was a cap, oldest first.
 * Rides whose week may have started before the data does aren't in any.
 * `rides` and `periods` should be all of them.
 * A week that's only partly in `range` is still whole, since its other rides count toward the cap.
 * `asOf` is how recent the data is, which can be after the last ride.
 */
export function capWeeks(
  rides: readonly Trip[],
  periods: readonly Period[],
  { asOf, range = ALL_DATES }: { asOf?: LocalTime; range?: DateRange } = {},
): CapWeek[] {
  const lastPeriod = periods.at(-1);
  const weeks = byCard(rides).flatMap((cardRides) =>
    periods.flatMap((period) => {
      const inPeriod = cardRides.filter(
        ({ time }) => time >= period.start && time <= period.end,
      );
      const until =
        period === lastPeriod && asOf ? later(period.end, asOf) : period.end;
      return splitWeeks(skipPartialWeek(inPeriod, period)).flatMap(
        ({ rides: week, countedFrom }): CapWeek[] => {
          const [first] = week;
          if (
            !first ||
            fareRulesOn(dateOf(first.time)).weeklyCap === null ||
            !week.some(({ time }) => isInRange(range, time))
          ) {
            return [];
          }
          const end = lastDayOfWeek(dateOf(first.time));
          return [
            {
              card: first.card,
              first: first.time,
              end,
              isPartial: dateOf(until) <= end,
              reached:
                week.find((ride) => ride.fare < fareFor(ride))?.time ?? null,
              countedFrom,
              rides: week.length,
              freeRides: week.filter(({ fare }) => fare === 0).length,
              paid: sum(week.map(({ fare }) => fare)),
              saved: sum(week.map((ride) => fareFor(ride) - ride.fare)),
            },
          ];
        },
      );
    }),
  );
  return weeks.sort((a, b) =>
    a.first < b.first ? -1 : a.first > b.first ? 1 : 0,
  );
}

/** Only the weeks that reached the cap. */
export function cappedWeeks(
  rides: readonly Trip[],
  periods: readonly Period[],
): CappedWeek[] {
  return capWeeks(rides, periods).flatMap((week) =>
    week.reached === null ? [] : [{ ...week, reached: week.reached }],
  );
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
