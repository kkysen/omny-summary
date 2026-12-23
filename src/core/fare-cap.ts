import type { Trip } from "./export.ts";
import { fareOn } from "./fares.ts";
import type { Cents } from "./money.ts";
import {
  ALL_DATES,
  dateOf,
  type DateRange,
  daysBetween,
  isInRange,
  type LocalDate,
} from "./time.ts";
import { byCard } from "./weekly-cap.ts";

/** A cap that could have been used, to see what it would have cost. */
export interface FareCap {
  readonly days: number;
  readonly cap: Cents;
  /** If `null`, the fare on each ride's date. */
  readonly fare: Cents | null;
}

/** The ones that every summary shows. */
export const COMPARED_CAPS: readonly FareCap[] = [
  { days: 7, cap: 3400, fare: 290 },
  { days: 30, cap: 13200, fare: 290 },
  { days: 7, cap: 3500, fare: 300 },
];

export interface FareCapResult {
  readonly cap: FareCap;
  /** The fares used, lowest first. */
  readonly fares: readonly Cents[];
  readonly uncappedFare: Cents;
  readonly cappedFare: Cents;
  readonly capsHit: number;
}

/**
 * What `rides`, oldest first and without transfers, would have cost with `cap`.
 * Only the ones in `range` are added up, but the ones before it can count toward the same cap.
 */
export function simulateFareCap(
  rides: readonly Trip[],
  cap: FareCap,
  range: DateRange = ALL_DATES,
): FareCapResult {
  const fares = new Set<Cents>();
  let uncappedFare = 0;
  let cappedFare = 0;
  let capsHit = 0;

  for (const cardRides of byCard(rides)) {
    let first: LocalDate | null = null;
    let spent = 0;
    for (const ride of cardRides) {
      const date = dateOf(ride.time);
      if (first === null || daysBetween(first, date) >= cap.days) {
        first = date;
        spent = 0;
      }
      const fare = cap.fare ?? fareOn(date);
      const charged = Math.min(fare, cap.cap - spent);
      spent += charged;
      if (!isInRange(range, ride.time)) {
        continue;
      }
      fares.add(fare);
      uncappedFare += fare;
      cappedFare += charged;
      if (charged > 0 && spent === cap.cap) {
        capsHit++;
      }
    }
  }

  return {
    cap,
    fares: [...fares].sort((a, b) => a - b),
    uncappedFare,
    cappedFare,
    capsHit,
  };
}
