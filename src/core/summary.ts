import { combineTrips, coveredPeriods } from "./combine.ts";
import type { Export, Trip } from "./export.ts";
import { fareOn } from "./fares.ts";
import { type Cents, divideRounded, sum } from "./money.ts";
import { dateOf, daysBetween, type Period } from "./time.ts";
import {
  checkWeeklyCaps,
  countWeeksCapped,
  type WeeklyCapCheck,
} from "./weekly-cap.ts";

export interface Count<T> {
  readonly value: T;
  readonly count: number;
}

export interface Summary {
  /** Oldest first. */
  readonly trips: readonly Trip[];
  /** The trips on the subway and buses that the cap covers, without transfers. */
  readonly rides: readonly Trip[];
  /** What the exports cover, oldest first. There are gaps between them. */
  readonly periods: readonly Period[];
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
  readonly weeklyCapCheck: WeeklyCapCheck;
}

export class NoTripsError extends Error {
  override name = "NoTripsError";

  constructor() {
    super("no trips in any export");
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
function isTransfer(trip: Trip): boolean {
  return trip.fare === 0 && trip.productType !== WEEKLY_CAP_TRIP;
}

function countValues<T>(values: readonly T[]): Count<T>[] {
  return [...Map.groupBy(values, (value) => value)]
    .map(([value, group]) => ({ value, count: group.length }))
    .sort((a, b) => b.count - a.count);
}

export function summarize(exports: readonly Export[]): Summary {
  const trips = combineTrips(exports);
  if (trips.length === 0) {
    throw new NoTripsError();
  }
  const periods = coveredPeriods(exports);
  const nyctTrips = trips.filter(isNyct);
  const rides = nyctTrips.filter((trip) => !isTransfer(trip));
  const rideFare = sum(rides.map((ride) => ride.fare));

  return {
    trips,
    rides,
    periods,
    days: sum(
      periods.map(({ start, end }) => Math.round(daysBetween(start, end))),
    ),
    modes: countValues(trips.map((trip) => trip.mode)),
    nyctTrips: nyctTrips.length,
    productTypes: countValues(
      trips.map((trip) =>
        isTransfer(trip) ? FREE_TRANSFER : trip.productType,
      ),
    ),
    fares: countValues(trips.map((trip) => trip.fare)),
    totalFare: sum(trips.map((trip) => trip.fare)),
    rideFare,
    weeksCapped: countWeeksCapped(rides),
    fareCapSaved:
      sum(rides.map((ride) => fareOn(dateOf(ride.time)))) - rideFare,
    weeklyCapCheck: checkWeeklyCaps(rides, periods),
  };
}

/** What a card with 5% back and $5 back for each capped week would have saved. */
export function futureCardSavings(summary: Summary): Cents {
  return divideRounded(summary.totalFare * 5, 100) + 500 * summary.weeksCapped;
}
