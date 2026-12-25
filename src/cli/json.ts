import { cardsIn } from "../core/cards.ts";
import type { FareCapResult } from "../core/fare-cap.ts";
import type { Cents } from "../core/money.ts";
import { countByHour } from "../core/ride-times.ts";
import { futureCardSavings, type Summary } from "../core/summary.ts";
import type { LocalDate, LocalTime } from "../core/time.ts";
import type { WeeklyCapDifference } from "../core/weekly-cap.ts";
import { WEEKDAY_NAMES } from "../display/format.ts";
import type { SummaryOptions } from "./text.ts";

interface DifferenceJson {
  readonly time: LocalTime;
  readonly charged: Cents;
  /** `null` if the ride was left out of the week, which has no expected fare of its own. */
  readonly expected: Cents | null;
  readonly weekStart: LocalDate;
}

function differenceJson(difference: WeeklyCapDifference): DifferenceJson[] {
  const { weekStart } = difference;
  switch (difference.kind) {
    case "uncounted":
      return difference.rides.map(({ time, fare }) => ({
        time,
        charged: fare,
        expected: null,
        weekStart,
      }));
    case "different fare": {
      const { ride, expected } = difference;
      return [{ time: ride.time, charged: ride.fare, expected, weekStart }];
    }
  }
}

function fareCapJson(result: FareCapResult) {
  const { cap, fares, uncappedFare, cappedFare, capsHit } = result;
  return {
    cap: cap.cap,
    days: cap.days,
    fares,
    uncappedFare,
    cappedFare,
    saved: uncappedFare - cappedFare,
    timesReached: capsHit,
    isPass: cap.isPass ?? false,
    fromMonday: cap.fromMonday ?? false,
    rides: result.rides,
    breakEvenRides: result.breakEvenRides,
  };
}

/**
 * The summary for other programs, with all money in cents, and times in New York.
 * It has no card or reference numbers, so it's safer to share than an export.
 */
export function summaryJson(summary: Summary, options: SummaryOptions): string {
  const { weeklyCapCheck: check } = summary;
  const { cards, splitCost } = cardsIn(summary);
  // Without the card numbers. `null` is one without trips in the range.
  const cardIndex = (card: string) =>
    cards.findIndex((other) => other.card === card) + 1 || null;
  const { weeks } = options;
  const json = {
    range: summary.range,
    periods: summary.periods,
    days: summary.days,
    trips: summary.trips.length,
    subwayAndBusTrips: summary.nyctTrips,
    rides: summary.rides.length,
    modes: summary.modes,
    productTypes: summary.productTypes,
    fares: summary.fares,
    totalFare: summary.totalFare,
    rideFare: summary.rideFare,
    weeklyCap: {
      weeksCapped: summary.weeksCapped,
      saved: summary.fareCapSaved,
      ridesChecked: check.rides,
      ridesNotChecked: check.uncheckedRides,
      charged: check.charged,
      expected: check.expected,
      expectedWithoutFreeRides: check.expectedWithoutFreeRides,
      differences: check.differences.flatMap(differenceJson),
    },
    halfFares: {
      rides: summary.halfFareRides,
      saved: summary.halfFareSaved,
    },
    asOf: summary.asOf,
    currentWeeks: summary.currentWeeks.map(({ card, ...week }) => ({
      card: cardIndex(card),
      ...week,
    })),
    cards: cards.map(({ card: _, ...rest }, i) => ({ card: i + 1, ...rest })),
    cardsLeftOut: options.excluded.length,
    splitCardCost: splitCost,
    ridesByWeekdayAndHour: countByHour(summary.rides),
    years: options.trends.years,
    months: options.trends.months,
    weeksStartOn: WEEKDAY_NAMES[weeks.start],
    calendarWeeks: weeks.calendar,
    capWeeks: weeks.cap.map(({ card, ...week }) => ({
      card: cardIndex(card),
      ...week,
    })),
    futureCardSavings: options.futureCard ? futureCardSavings(summary) : null,
    rideChangePercent: options.rideChange,
    fareCaps: options.fareCaps.map(fareCapJson),
  };
  return `${JSON.stringify(json, null, 2)}\n`;
}
