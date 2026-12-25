import type { Trip } from "./export.ts";
import type { Cents } from "./money.ts";
import { addDays, dateOf, type LocalDate, weekday } from "./time.ts";

export interface FareRules {
  readonly start: LocalDate;
  readonly fare: Cents;
  /** `null` if there wasn't a cap. */
  readonly weeklyCap: Cents | null;
  /** For Fair Fares and Reduced Fare, which cost the same. Their weekly cap is half too. */
  readonly halfFare: Cents;
  /** If weeks for the cap are Monday to Sunday, not 7 days from the first ride. */
  readonly mondayWeeks: boolean;
}

/** A trip from before OMNY launched, so its date must be wrong. */
export class UnknownFareError extends Error {
  override name = "UnknownFareError";
}

function rules(
  start: string,
  fare: Cents,
  weeklyCap: Cents | null,
  halfFare: Cents,
  mondayWeeks = false,
): FareRules {
  return {
    start: start as LocalDate,
    fare,
    weeklyCap,
    halfFare,
    mondayWeeks,
  };
}

/** When OMNY launched. */
const LAUNCH = rules("2019-05-31", 275, null, 135);

/** Newest first. */
export const FARES: readonly FareRules[] = [
  rules("2026-01-04", 300, 3500, 150),
  rules("2023-08-20", 290, 3400, 145),
  rules("2022-02-28", 275, 3300, 135, true),
  LAUNCH,
];

export function fareRulesOn(date: LocalDate): FareRules {
  const found = FARES.find((rules) => date >= rules.start);
  if (!found) {
    throw new UnknownFareError(
      `no known fare for ${date}, before OMNY launched on ${LAUNCH.start}`,
    );
  }
  return found;
}

export function fareOn(date: LocalDate): Cents {
  return fareRulesOn(date).fare;
}

/** The fare and weekly cap for `ride`, before the cap makes it cheaper. */
export function fareRulesFor(
  ride: Trip,
): Pick<FareRules, "fare" | "weeklyCap"> {
  const rules = fareRulesOn(dateOf(ride.time));
  return ride.isHalfFare
    ? {
        fare: rules.halfFare,
        weeklyCap: rules.weeklyCap === null ? null : rules.weeklyCap / 2,
      }
    : rules;
}

export function fareFor(ride: Trip): Cents {
  return fareRulesFor(ride).fare;
}

/** If `fare` was ever the half fare. */
export function isHalfFareAmount(fare: Cents): boolean {
  return FARES.some(({ halfFare }) => halfFare === fare);
}

/**
 * Find the rides with Fair Fares or Reduced Fare, from what they cost.
 * The cap never leaves exactly half a fare to pay for a full-fare ride.
 * Free rides and ones for less than half are like the last ride before them on the same card,
 * or the next one after them if there isn't any.
 * A card can change, such as when Reduced Fare is added to it.
 */
export function markHalfFares(rides: readonly Trip[]): Trip[] {
  const isHalf = new Map<Trip, boolean>();
  for (const cardRides of Map.groupBy(rides, ({ card }) => card).values()) {
    const known = cardRides.map(({ fare, time }) => {
      const { halfFare } = fareRulesOn(dateOf(time));
      return fare < halfFare ? null : fare === halfFare;
    });
    let last = known.find((half) => half !== null) ?? false;
    for (const [i, ride] of cardRides.entries()) {
      last = known[i] ?? last;
      isHalf.set(ride, last);
    }
  }
  return rides.map((ride) =>
    isHalf.get(ride) ? { ...ride, isHalfFare: true } : ride,
  );
}

/** If `date` is in the weekly cap's week whose first ride is on `first`. */
export function isInWeek(first: LocalDate, date: LocalDate): boolean {
  return date <= lastDayOfWeek(first);
}

export function lastDayOfWeek(first: LocalDate): LocalDate {
  const days = fareRulesOn(first).mondayWeeks ? 7 - weekday(first) : 7;
  return addDays(first, days - 1);
}
