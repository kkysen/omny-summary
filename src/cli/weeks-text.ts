import type { TrendPoint } from "../core/trends.ts";
import { dateOf } from "../core/time.ts";
import type { CapWeek } from "../core/weekly-cap.ts";
import { CAP_WEEKS_NOTE, reachedText } from "../display/cap-weeks.ts";
import {
  cardEnd,
  formatCount,
  formatDate,
  formatMoney,
  WEEKDAY_NAMES,
} from "../display/format.ts";
import type { Column, Layout } from "./layout.ts";
import { trendTable } from "./trends-text.ts";

export const WEEK_CHOICES = ["none", "calendar", "cap", "all"] as const;
export type WeekChoice = (typeof WEEK_CHOICES)[number];

export interface Weeks {
  readonly calendar: readonly TrendPoint[];
  /** The day that `calendar`'s start on, where 0 is Monday. */
  readonly start: number;
  readonly cap: readonly CapWeek[];
}

const PARTIAL_NOTE = "* Only some of its days have data.";

function calendarWeeks(layout: Layout, { calendar, start }: Weeks): string {
  return layout.section(
    "Calendar weeks",
    trendTable(layout, "Week of", calendar, "main"),
    layout.note(`Weeks start on ${WEEKDAY_NAMES[start]}.`),
    calendar.some(({ isPartial }) => isPartial)
      ? layout.note(PARTIAL_NOTE)
      : [],
  );
}

function capWeeksText(layout: Layout, { cap: weeks }: Weeks): string {
  const right = (header: string): Column => ({ header, align: "right" });
  const hasCards = new Set(weeks.map(({ card }) => card)).size > 1;
  return layout.section(
    "Weekly cap weeks",
    layout.table(
      [
        { header: "First ride" },
        ...(hasCards ? [{ header: "Card" }] : []),
        { header: "Last day" },
        { header: "Reached" },
        right("Rides"),
        right("Free"),
        right("Saved"),
        right("Paid"),
      ],
      weeks.map((week) => ({
        cells: [
          `${formatDate(dateOf(week.first))}${week.isPartial ? "*" : ""}`,
          ...(hasCards ? [cardEnd(week.card)] : []),
          formatDate(week.end),
          week.reached === null
            ? reachedText(week)
            : layout.style("green", reachedText(week)),
          formatCount(week.rides),
          formatCount(week.freeRides),
          formatMoney(week.saved),
          formatMoney(week.paid),
        ],
        bar: week.paid,
      })),
    ),
    layout.note(CAP_WEEKS_NOTE),
    weeks.some(({ isPartial }) => isPartial) ? layout.note(PARTIAL_NOTE) : [],
  );
}

export function weeksText(
  layout: Layout,
  weeks: Weeks,
  choice: WeekChoice,
): string[] {
  return [
    ...(choice === "calendar" || choice === "all"
      ? [calendarWeeks(layout, weeks)]
      : []),
    ...(choice === "cap" || choice === "all"
      ? [capWeeksText(layout, weeks)]
      : []),
  ];
}
