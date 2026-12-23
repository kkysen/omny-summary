import type { Export, Trip } from "./export.ts";
import { earlier, later, type LocalTime, type Period } from "./time.ts";

/** Different trips with the same reference, so exports can't be combined safely. */
export class ReferenceConflictError extends Error {
  override name = "ReferenceConflictError";

  constructor(
    readonly first: Trip,
    readonly second: Trip,
  ) {
    super(
      `different trips, at ${first.time} and ${second.time}, have the same reference: ${first.reference}`,
    );
  }
}

/** The first and last trips' times, or `null` without any trips. */
export function tripPeriod(trips: Iterable<Trip>): Period | null {
  let period: Period | null = null;
  for (const { time } of trips) {
    period = period
      ? { start: earlier(period.start, time), end: later(period.end, time) }
      : { start: time, end: time };
  }
  return period;
}

function compare<T extends string>(a: T, b: T): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Combine exports that may overlap, oldest trip first.
 * A trip is identified by its card and time.
 * If exports disagree on a trip, the one with the latest trips wins.
 */
export function combineTrips(exports: readonly Export[]): Trip[] {
  const lastTrip = (e: Export): LocalTime | "" =>
    tripPeriod(e.trips)?.end ?? "";
  const byLastTrip = exports
    .map((e) => ({ trips: e.trips, last: lastTrip(e) }))
    .sort((a, b) => compare<string>(a.last, b.last));

  const trips = new Map<string, Trip>();
  for (const trip of byLastTrip.flatMap(({ trips }) => trips)) {
    const key = `${trip.card} ${trip.time}`;
    // Deleting it first moves it to the end, so trips at the same time
    // are in the winning export's order.
    trips.delete(key);
    trips.set(key, trip);
  }

  const byReference = new Map<string, Trip>();
  for (const trip of trips.values()) {
    const other = byReference.get(trip.reference);
    if (other) {
      throw new ReferenceConflictError(other, trip);
    }
    byReference.set(trip.reference, trip);
  }
  return [...trips.values()].sort((a, b) => compare(a.time, b.time));
}

/** Join the periods that overlap or touch, earliest first. */
export function mergePeriods(periods: readonly Period[]): Period[] {
  const merged: Period[] = [];
  for (const period of periods.toSorted((a, b) => compare(a.start, b.start))) {
    const last = merged.at(-1);
    if (last && period.start <= last.end) {
      merged[merged.length - 1] = {
        start: last.start,
        end: later(last.end, period.end),
      };
    } else {
      merged.push(period);
    }
  }
  return merged;
}

/**
 * The periods the exports cover, with overlapping ones merged.
 * They're limited to between the first and last trip.
 * `.csv`s don't say what period they cover, so this uses their first and last trips.
 */
export function coveredPeriods(exports: readonly Export[]): Period[] {
  const all = tripPeriod(exports.flatMap((e) => e.trips));
  if (!all) {
    return [];
  }

  const periods = exports
    .flatMap(({ trips, requested }) => {
      const actual = tripPeriod(trips);
      if (!actual) {
        // It still shows that there were no trips then.
        return requested ? [requested] : [];
      }
      if (!requested) {
        return [actual];
      }
      // A zip that was made again can have the wrong time for when the export was made,
      // but it still has to cover its own trips.
      return [
        { start: requested.start, end: later(requested.end, actual.end) },
      ];
    })
    .map(({ start, end }) => ({
      start: later(start, all.start),
      end: earlier(end, all.end),
    }))
    .filter(({ start, end }) => start <= end);

  return mergePeriods(periods);
}
