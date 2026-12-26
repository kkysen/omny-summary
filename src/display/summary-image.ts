import type { FareCapResult } from "../core/fare-cap.ts";
import type { Cents } from "../core/money.ts";
import type { Summary } from "../core/summary.ts";
import { type LocalTime, dateOf } from "../core/time.ts";
import { fareCapDescription } from "./fare-cap-text.ts";
import {
  formatCount,
  formatDate,
  formatMoney,
  formatPercent,
  formatPerRide,
  formatRatio,
  MONTHS,
} from "./format.ts";
import type { Measure } from "./measures.ts";

/** What can be left off of the image of a summary, since it's personal. */
export interface ImageChoices {
  readonly money: boolean;
  /** Without them, there are only months, so days and weeks away can't be seen either. */
  readonly dates: boolean;
  /** When the user rides, which shows their routine. */
  readonly hours: boolean;
  /** Fair Fares or Reduced Fare, which says something about income, age, or disability. */
  readonly halfFares: boolean;
}

export const ALL_CHOICES: ImageChoices = {
  money: true,
  dates: true,
  hours: true,
  halfFares: true,
};

/** If the user wants to hide that they have half fares. */
export function hidesHalfFares(
  { halfFareRides }: Summary,
  { halfFares }: ImageChoices,
): boolean {
  return halfFareRides > 0 && !halfFares;
}

/** If amounts can be shown. What was paid for each ride would show that it's a half fare. */
export function showsMoney(summary: Summary, choices: ImageChoices): boolean {
  return choices.money && !hidesHalfFares(summary, choices);
}

export interface ImageFact {
  readonly name: string;
  readonly value: string;
}

export function imageFacts(
  summary: Summary,
  choices: ImageChoices,
): ImageFact[] {
  const { rides, rideFare, fareCapSaved, days, weeksCapped } = summary;
  const { totalFare, halfFareRides, halfFareSaved } = summary;
  const hasMoney = showsMoney(summary, choices);
  const subway = rides.filter(({ mode }) => mode === "Subway").length;
  const percentSaved = formatPercent(fareCapSaved, rideFare + fareCapSaved);
  return [
    { name: "subway and bus rides", value: formatCount(rides.length) },
    { name: "rides a week", value: formatRatio(rides.length * 7, days) },
    { name: "on the subway", value: formatPercent(subway, rides.length) },
    {
      name: weeksCapped === 1 ? "week capped" : "weeks capped",
      value: formatCount(weeksCapped),
    },
    ...(hasMoney
      ? [
          { name: "paid", value: formatMoney(totalFare) },
          { name: "a ride", value: formatPerRide(rideFare, rides.length) },
        ]
      : []),
    {
      name: "saved by the weekly cap",
      value: hasMoney ? formatMoney(fareCapSaved) : percentSaved,
    },
    ...(halfFareRides > 0 && choices.halfFares
      ? [
          {
            name: "saved by half fares",
            value: hasMoney
              ? formatMoney(halfFareSaved)
              : formatPercent(halfFareSaved, rideFare + halfFareSaved),
          },
        ]
      : []),
  ];
}

/** What the image covers. */
export function imageDates(
  { periods }: Summary,
  { dates }: Pick<ImageChoices, "dates"> = { dates: true },
): string {
  const start = periods[0]?.start;
  const end = periods.at(-1)?.end;
  if (start === undefined || end === undefined) {
    return "";
  }
  const month = (time: LocalTime) =>
    `${MONTHS[Number(time.slice(5, 7)) - 1]} ${time.slice(0, 4)}`;
  const text = (time: LocalTime) =>
    dates ? formatDate(dateOf(time)) : month(time);
  return text(start) === text(end)
    ? text(start)
    : `${text(start)} to ${text(end)}`;
}

/** If a graph of `measure` has only what's chosen. */
export function canShowMeasure(
  measure: Measure,
  summary: Summary,
  choices: ImageChoices,
): boolean {
  return measure.unit !== "money" || showsMoney(summary, choices);
}

export interface ImageCap {
  readonly name: string;
  /** `null` without money. */
  readonly cost: string | null;
  readonly difference: string;
}

/**
 * What other fares and caps would have cost, compared to what was paid.
 * There are none to hide half fares, since the differences would show them.
 */
export function imageCaps(
  summary: Summary,
  choices: ImageChoices,
  results: readonly FareCapResult[],
): ImageCap[] {
  if (hidesHalfFares(summary, choices)) {
    return [];
  }
  const hasMoney = showsMoney(summary, choices);
  const paid: Cents = summary.rideFare;
  const others = results.map(({ cap, cappedFare }) => {
    const change = Math.abs(cappedFare - paid);
    const amount = hasMoney ? formatMoney(change) : formatPercent(change, paid);
    return {
      name: fareCapDescription(cap),
      cost: hasMoney ? formatMoney(cappedFare) : null,
      difference:
        change === 0
          ? "the same"
          : `${amount} ${cappedFare > paid ? "more" : "less"}`,
    };
  });
  return hasMoney && others.length > 0
    ? // It can be less than the total, which has every kind of trip.
      [
        {
          name: "What I paid for these rides",
          cost: formatMoney(paid),
          difference: "",
        },
        ...others,
      ]
    : others;
}
