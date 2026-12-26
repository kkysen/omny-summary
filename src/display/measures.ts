import type { TrendPoint, TrendUnit } from "../core/trends.ts";
import type { LocalDate } from "../core/time.ts";
import {
  formatCount,
  formatDate,
  formatMoney,
  formatPerRide,
  formatRatio,
  MONTHS,
} from "./format.ts";

/** Something to graph for each year, month, week, or day. */
export interface Measure {
  readonly name: string;
  /** For when `name` isn't clear without the others. */
  readonly longName?: string;
  /** What `value` is in, with money in cents. */
  readonly unit: "count" | "money";
  /** `null` if there's nothing to measure, such as the fare per ride without rides. */
  readonly value: (point: TrendPoint) => number | null;
  readonly text: (point: TrendPoint) => string;
  readonly isMain: boolean;
}

function count(
  name: string,
  value: (point: TrendPoint) => number,
  isMain = false,
): Measure {
  return {
    name,
    unit: "count",
    value,
    text: (point) => formatCount(value(point)),
    isMain,
  };
}

function money(
  name: string,
  value: (point: TrendPoint) => number,
  isMain = false,
): Measure {
  return {
    name,
    unit: "money",
    value,
    text: (point) => formatMoney(value(point)),
    isMain,
  };
}

export const RIDES = count("Rides", (point) => point.rides, true);
export const PAID = money("Paid", (point) => point.totalFare, true);
export const PER_RIDE: Measure = {
  name: "Per ride",
  longName: "Paid per ride",
  unit: "money",
  value: ({ rideFare, rides }) => (rides === 0 ? null : rideFare / rides),
  text: ({ rideFare, rides }) => formatPerRide(rideFare, rides),
  isMain: true,
};
export const PER_WEEK: Measure = {
  name: "Rides per week",
  unit: "count",
  value: ({ rides, days }) => (days === 0 ? null : (rides * 7) / days),
  text: ({ rides, days }) => formatRatio(rides * 7, days),
  isMain: false,
};
export const SAVED = money(
  "Saved by the weekly cap",
  (point) => point.fareCapSaved,
);
export const WEEKS_CAPPED = count("Weeks capped", (point) => point.weeksCapped);

export const MEASURES: readonly Measure[] = [
  RIDES,
  PAID,
  PER_RIDE,
  PER_WEEK,
  SAVED,
  WEEKS_CAPPED,
  count("Subway rides", (point) => point.subwayRides),
  count("Bus rides", (point) => point.busRides),
  count("Free transfers", (point) => point.transfers),
];

/** In a week or a day, the rides per week are only the rides again. */
export function measuresFor(unit: TrendUnit): readonly Measure[] {
  return unit === "week" || unit === "day"
    ? MEASURES.filter((measure) => measure !== PER_WEEK)
    : MEASURES;
}

/** `2026`, `Mar 2026`, or `Mar 02, 2026`. */
export function pointName({ name }: TrendPoint): string {
  const [year = "", month, day] = name.split("-");
  if (day !== undefined) {
    return formatDate(name as LocalDate);
  }
  return month === undefined ? year : `${MONTHS[Number(month) - 1]} ${year}`;
}
