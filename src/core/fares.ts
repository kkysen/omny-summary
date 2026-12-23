import type { Cents } from "./money.ts";
import { addDays, type LocalDate, weekday } from "./time.ts";

export interface FareRules {
  readonly start: LocalDate;
  readonly fare: Cents;
  /** `null` if there wasn't a cap. */
  readonly weeklyCap: Cents | null;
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
  mondayWeeks = false,
): FareRules {
  return { start: start as LocalDate, fare, weeklyCap, mondayWeeks };
}

/** When OMNY launched. */
const LAUNCH = rules("2019-05-31", 275, null);

/** Newest first. */
export const FARES: readonly FareRules[] = [
  rules("2026-01-04", 300, 3500),
  rules("2023-08-20", 290, 3400),
  rules("2022-02-28", 275, 3300, true),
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

/** If `date` is in the weekly cap's week whose first ride is on `first`. */
export function isInWeek(first: LocalDate, date: LocalDate): boolean {
  return date <= lastDayOfWeek(first);
}

export function lastDayOfWeek(first: LocalDate): LocalDate {
  const days = fareRulesOn(first).mondayWeeks ? 7 - weekday(first) : 7;
  return addDays(first, days - 1);
}
