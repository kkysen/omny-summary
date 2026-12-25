import { combineTrips, coveredPeriods } from "./combine.ts";
import { coveredUntil } from "./coverage.ts";
import type { Export, Trip } from "./export.ts";
import { fareFor, markHalfFares } from "./fares.ts";
import { type Cents, divideRounded, sum } from "./money.ts";
import {
  ALL_DATES,
  type DateRange,
  daysBetween,
  earlier,
  endOf,
  isInRange,
  limitPeriod,
  type LocalTime,
  type Period,
} from "./time.ts";
import {
  capReachedDates,
  checkWeeklyCaps,
  type CurrentWeek,
  currentWeeks,
  realFares,
  type WeeklyCapCheck,
} from "./weekly-cap.ts";

export interface Count<T> {
  readonly value: T;
  readonly count: number;
}

export interface Summary {
  /** The dates that everything but `allRides` is limited to. */
  readonly range: DateRange;
  /** Oldest first. */
  readonly trips: readonly Trip[];
  /** The trips on the subway and buses that the cap covers, without transfers. */
  readonly rides: readonly Trip[];
  /** `rides` for every date, since caps can start before the range. */
  readonly allRides: readonly Trip[];
  /** What the exports cover, oldest first. There are gaps between them. */
  readonly periods: readonly Period[];
  /** `periods` for every date, like `allRides`. */
  readonly allPeriods: readonly Period[];
  /** Without the gaps. */
  readonly days: number;
  /** Most common first, like all of the counts. */
  readonly modes: readonly Count<string>[];
  /** Subway and bus trips, including transfers. */
  readonly nyctTrips: number;
  readonly productTypes: readonly Count<string>[];
  readonly fares: readonly Count<Cents>[];
  /** For every trip. */
  readonly totalFare: Cents;
  /** For only `rides`. */
  readonly rideFare: Cents;
  readonly weeksCapped: number;
  readonly fareCapSaved: Cents;
  /** The ones in `rides` with Fair Fares or Reduced Fare. */
  readonly halfFareRides: number;
  /**
   * How much more they would have cost with full fares, and the full weekly cap.
   * It compares the real caps, not what was charged, so OMNY's mistakes don't matter.
   */
  readonly halfFareSaved: Cents;
  readonly weeklyCapCheck: WeeklyCapCheck;
  /** The end of the newest export, or of the range if that's earlier. */
  readonly asOf: LocalTime;
  /** The weeks in progress at `asOf`. */
  readonly currentWeeks: readonly CurrentWeek[];
}

export class NoTripsError extends Error {
  override name = "NoTripsError";

  constructor(range: DateRange) {
    const limits = [
      ...(range.from ? [` from ${range.from}`] : []),
      ...(range.to ? [` to ${range.to}`] : []),
    ];
    super(`no trips in any export${limits.join("")}`);
  }
}

export const FREE_TRANSFER = "Free Transfer";
const WEEKLY_CAP_TRIP = "Free Trip – Weekly Fare Cap";

/** `UNKNOWN` trips are charged the base fare and count toward the weekly cap. */
const NYCT_MODES: ReadonlySet<string> = new Set(["Subway", "Bus", "UNKNOWN"]);

function isNyct(trip: Trip): boolean {
  return NYCT_MODES.has(trip.mode);
}

/** Newer exports list free transfers as `Stored Value` for $0.00, not `Free Transfer`. */
export function isTransfer(trip: Trip): boolean {
  return trip.fare === 0 && trip.productType !== WEEKLY_CAP_TRIP;
}

/** What `rides` would have cost without the weekly cap. */
export function uncappedFareOf(rides: readonly Trip[]): Cents {
  return sum(rides.map(fareFor));
}

function halfFareSavings(allRides: readonly Trip[], range: DateRange): Cents {
  const half = allRides.filter(({ isHalfFare }) => isHalfFare);
  const full = half.map((ride): Trip => ({ ...ride, isHalfFare: false }));
  return realFares(full, range).fare - realFares(half, range).fare;
}

function countValues<T>(values: readonly T[]): Count<T>[] {
  return [...Map.groupBy(values, (value) => value)]
    .map(([value, group]) => ({ value, count: group.length }))
    .sort((a, b) => b.count - a.count);
}

function isRide(trip: Trip): boolean {
  return isNyct(trip) && !isTransfer(trip);
}

export function summarize(
  exports: readonly Export[],
  range: DateRange = ALL_DATES,
): Summary {
  const allTrips = combineTrips(exports);
  const trips = allTrips.filter(({ time }) => isInRange(range, time));
  const lastTrip = trips.at(-1);
  if (!lastTrip) {
    throw new NoTripsError(range);
  }
  const allPeriods = coveredPeriods(exports);
  const until = coveredUntil(exports) ?? lastTrip.time;
  const asOf = range.to ? earlier(until, endOf(range.to)) : until;
  const periods = allPeriods.flatMap(
    (period) => limitPeriod(period, range) ?? [],
  );
  const allRides = markHalfFares(allTrips.filter(isRide));
  const rides = allRides.filter(({ time }) => isInRange(range, time));
  const rideFare = sum(rides.map((ride) => ride.fare));

  return {
    range,
    trips,
    rides,
    allRides,
    periods,
    allPeriods,
    days: sum(
      periods.map(({ start, end }) => Math.round(daysBetween(start, end))),
    ),
    modes: countValues(trips.map((trip) => trip.mode)),
    nyctTrips: trips.filter(isNyct).length,
    productTypes: countValues(
      trips.map((trip) =>
        isTransfer(trip) ? FREE_TRANSFER : trip.productType,
      ),
    ),
    fares: countValues(trips.map((trip) => trip.fare)),
    totalFare: sum(trips.map((trip) => trip.fare)),
    rideFare,
    weeksCapped: capReachedDates(rides).length,
    fareCapSaved: uncappedFareOf(rides) - rideFare,
    halfFareRides: rides.filter(({ isHalfFare }) => isHalfFare).length,
    halfFareSaved: halfFareSavings(allRides, range),
    weeklyCapCheck: checkWeeklyCaps(allRides, allPeriods, range),
    asOf,
    currentWeeks: currentWeeks(allRides, allPeriods, asOf),
  };
}

/** What a card with 5% back and $5 back for each capped week would have saved. */
export function futureCardSavings(summary: Summary): Cents {
  return divideRounded(summary.totalFare * 5, 100) + 500 * summary.weeksCapped;
}
