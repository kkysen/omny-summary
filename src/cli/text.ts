import type { FareCapResult } from "../core/fare-cap.ts";
import { fareOn } from "../core/fares.ts";
import { type Cents, divideRounded, formatDollars } from "../core/money.ts";
import {
  type Count,
  futureCardSavings,
  type Summary,
} from "../core/summary.ts";
import { dateOf, type LocalDate, type LocalTime } from "../core/time.ts";
import type { WeeklyCapDifference } from "../core/weekly-cap.ts";
import { type Column, Layout, type Output, type Row } from "./layout.ts";

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

const LABEL: Column = {};
const NUMBER: Column = { align: "right" };

function formatDate(date: LocalDate): string {
  const [year, month, day] = date.split("-");
  return `${MONTHS[Number(month) - 1]} ${day}, ${year}`;
}

/** Always as wide, so a column of them lines up. */
function formatTime(time: LocalTime): string {
  const hour = Number(time.slice(11, 13));
  const hour12 = String(hour % 12 || 12).padStart(2);
  return `${formatDate(dateOf(time))} ${hour12}:${time.slice(14, 16)} ${hour < 12 ? "AM" : "PM"}`;
}

function formatCount(count: number): string {
  return count.toLocaleString("en-US");
}

/** With commas, unlike `formatDollars`. */
function formatMoney(amount: Cents): string {
  return formatDollars(amount).replace(/\d+/, (dollars) =>
    formatCount(Number(dollars)),
  );
}

function formatPercent(part: number, total: number): string {
  const tenths = total === 0 ? 0 : divideRounded(part * 1000, total);
  return `${(tenths / 10).toFixed(1)}%`;
}

function formatPerRide(fare: Cents, rides: number): string {
  return rides === 0 ? "n/a" : formatMoney(divideRounded(fare, rides));
}

/** One amount, or the lowest and highest of several. */
function formatFares(fares: readonly Cents[]): string {
  if (fares.length === 0) {
    return "";
  }
  const lowest = formatMoney(Math.min(...fares));
  const highest = formatMoney(Math.max(...fares));
  return lowest === highest ? lowest : `${lowest}–${highest}`;
}

function modeName(mode: string): string {
  switch (mode) {
    case "Light Rail":
      return "JFK AirTrain";
    case "UNKNOWN":
      return "Unknown";
    default:
      return mode;
  }
}

function countTable<T>(
  layout: Layout,
  header: string,
  counts: readonly Count<T>[],
  format: (value: T) => string,
  align: Pick<Column, "align"> = {},
): string[] {
  const total = counts.reduce((sum, { count }) => sum + count, 0);
  return layout.table(
    [
      { header, ...align },
      { header: "Trips", align: "right" },
      { header: "Share", align: "right" },
    ],
    counts.map(({ value, count }) => ({
      cells: [format(value), formatCount(count), formatPercent(count, total)],
      bar: count,
    })),
  );
}

function overview(layout: Layout, summary: Summary): string {
  const { periods, trips, nyctTrips, rides, days } = summary;
  const [first] = periods;
  const last = periods.at(-1);
  const gaps = periods.slice(1).map(({ start }, i) => {
    const previous = periods[i];
    return {
      cells: [
        "No data",
        `${previous ? formatTime(previous.end) : ""} to ${formatTime(start)}`,
      ],
    };
  });
  return layout.section(
    "Overview",
    layout.table(
      [LABEL, LABEL],
      [
        { cells: ["From", first ? formatTime(first.start) : ""] },
        ...gaps,
        { cells: ["To", last ? formatTime(last.end) : ""] },
      ],
    ),
    layout.table(
      [LABEL, NUMBER],
      [
        { cells: ["Days", formatCount(days)] },
        { cells: ["Trips", formatCount(trips.length)] },
        { cells: ["On the subway and buses", formatCount(nyctTrips)] },
        { cells: ["Without transfers", formatCount(rides.length)] },
      ],
    ),
  );
}

function rides(layout: Layout, summary: Summary): string {
  return layout.section(
    "Rides",
    countTable(layout, "Mode", summary.modes, modeName),
    countTable(layout, "Product type", summary.productTypes, String),
    countTable(layout, "Fare", summary.fares, formatMoney, { align: "right" }),
  );
}

function money(layout: Layout, summary: Summary): string {
  const { totalFare, rideFare, fareCapSaved } = summary;
  const uncappedFare = totalFare + fareCapSaved;
  return layout.section(
    "Money",
    layout.table(
      [LABEL, NUMBER, NUMBER],
      [
        {
          cells: [
            "Paid",
            layout.style("bold", formatMoney(totalFare)),
            formatPercent(totalFare, uncappedFare),
          ],
          bar: totalFare,
        },
        {
          cells: [
            "Saved by the weekly cap",
            layout.style("green", formatMoney(fareCapSaved)),
            formatPercent(fareCapSaved, uncappedFare),
          ],
          bar: fareCapSaved,
        },
        { cells: ["Without the cap", formatMoney(uncappedFare), ""] },
        {
          cells: [
            "Per subway or bus ride",
            formatPerRide(rideFare, summary.rides.length),
            "",
          ],
        },
      ],
    ),
  );
}

function differenceRows(
  layout: Layout,
  difference: WeeklyCapDifference,
): Row[] {
  const weekStart = formatDate(difference.weekStart);
  switch (difference.kind) {
    case "uncounted":
      return difference.rides.map(({ time, fare }) => ({
        cells: [formatTime(time), formatMoney(fare), "not counted", weekStart],
      }));
    case "different fare": {
      const { ride, expected } = difference;
      const style = ride.fare > expected ? "red" : "green";
      return [
        {
          cells: [
            formatTime(ride.time),
            layout.style(style, formatMoney(ride.fare)),
            formatMoney(expected),
            weekStart,
          ],
        },
      ];
    }
  }
}

function weeklyCap(layout: Layout, summary: Summary): string {
  const check = summary.weeklyCapCheck;
  function compare(expected: Cents): string {
    const difference = check.charged - expected;
    const amount = formatMoney(Math.abs(difference));
    if (difference === 0) {
      return "the same";
    }
    return difference > 0
      ? layout.style("red", `charged ${amount} more`)
      : layout.style("green", `charged ${amount} less`);
  }
  const hasFewerRides = check.expectedWithoutFreeRides !== check.expected;
  const hasUncounted = check.differences.some(
    ({ kind }) => kind === "uncounted",
  );

  return layout.section(
    "Weekly cap",
    layout.table(
      [LABEL, NUMBER, LABEL],
      [
        { cells: ["Weeks capped", formatCount(summary.weeksCapped), ""] },
        { cells: ["Rides checked", formatCount(check.rides), ""] },
        ...(check.uncheckedRides > 0
          ? [
              {
                cells: [
                  "Rides not checked",
                  formatCount(check.uncheckedRides),
                  "their week may have started before the data",
                ],
              },
            ]
          : []),
        { cells: ["Charged", formatMoney(check.charged), ""] },
        {
          cells: [
            "Expected",
            formatMoney(check.expected),
            compare(check.expected),
          ],
        },
        ...(hasFewerRides
          ? [
              {
                cells: [
                  "Expected with fewer rides",
                  formatMoney(check.expectedWithoutFreeRides),
                  compare(check.expectedWithoutFreeRides),
                ],
              },
            ]
          : []),
      ],
    ),
    hasFewerRides
      ? layout.note(
          "“Fewer rides” leaves out free ones that shouldn't have been free, since you may not have taken them otherwise.",
        )
      : [],
    check.differences.length > 0
      ? layout.table(
          [
            { header: "Charged differently" },
            { header: "Charged", align: "right" },
            { header: "Expected", align: "right" },
            { header: "Week of" },
          ],
          check.differences.flatMap((difference) =>
            differenceRows(layout, difference),
          ),
        )
      : [],
    hasUncounted
      ? layout.note(
          "OMNY left the “not counted” rides out of the capped week that started after them.",
        )
      : [],
  );
}

function futureCard(layout: Layout, summary: Summary): string {
  const saved = futureCardSavings(summary);
  const combined = saved + summary.fareCapSaved;
  const uncappedFare = summary.totalFare + summary.fareCapSaved;
  return layout.section(
    "Future card",
    layout.table(
      [LABEL, NUMBER, NUMBER],
      [
        {
          cells: [
            "Would have saved",
            layout.style("green", formatMoney(saved)),
            formatPercent(saved, summary.totalFare),
          ],
        },
        {
          cells: [
            "With the weekly cap",
            layout.style("green", formatMoney(combined)),
            formatPercent(combined, uncappedFare),
          ],
        },
        {
          cells: [
            "Per subway or bus ride",
            formatPerRide(summary.rideFare - saved, summary.rides.length),
            "",
          ],
        },
      ],
    ),
  );
}

function fareCaps(
  layout: Layout,
  summary: Summary,
  results: readonly FareCapResult[],
): string {
  const rideCount = summary.rides.length;
  function row(
    name: string,
    fares: readonly Cents[],
    cost: Cents,
    saved: Cents,
    capsHit: number,
  ): Row {
    return {
      cells: [
        name,
        formatFares(fares),
        formatCount(capsHit),
        formatPerRide(cost, rideCount),
        formatMoney(cost),
        layout.style("green", formatMoney(saved)),
        formatPercent(saved, cost + saved),
      ],
      bar: saved,
    };
  }
  return layout.section(
    "Fare caps",
    layout.table(
      [
        { header: "Cap" },
        { header: "Fare" },
        { header: "Reached", align: "right" },
        { header: "Per ride", align: "right" },
        { header: "Cost", align: "right" },
        { header: "Saved", align: "right" },
        { header: "", align: "right" },
      ],
      [
        row(
          "What you paid",
          summary.rides.map(({ time }) => fareOn(dateOf(time))),
          summary.rideFare,
          summary.fareCapSaved,
          summary.weeksCapped,
        ),
        ...results.map(({ cap, fares, uncappedFare, cappedFare, capsHit }) =>
          row(
            `${formatMoney(cap.cap).replace(/\.00$/, "")}/${cap.days} days`,
            fares,
            cappedFare,
            uncappedFare - cappedFare,
            capsHit,
          ),
        ),
      ],
    ),
    layout.note(
      "What your subway and bus rides would have cost with other caps, without transfers.",
    ),
  );
}

export interface SummaryOptions {
  readonly futureCard: boolean;
  readonly fareCaps: readonly FareCapResult[];
}

export function summaryText(
  summary: Summary,
  options: SummaryOptions,
  output: Output,
): string {
  const layout = new Layout(output);
  return [
    overview(layout, summary),
    rides(layout, summary),
    money(layout, summary),
    weeklyCap(layout, summary),
    ...(options.futureCard ? [futureCard(layout, summary)] : []),
    fareCaps(layout, summary, options.fareCaps),
  ].join("\n");
}
