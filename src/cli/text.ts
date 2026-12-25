import { cardsIn } from "../core/cards.ts";
import type { FareCapResult } from "../core/fare-cap.ts";
import type { Cents } from "../core/money.ts";
import { countByHour } from "../core/ride-times.ts";
import {
  type Count,
  futureCardSavings,
  type Summary,
} from "../core/summary.ts";
import type { LocalDate } from "../core/time.ts";
import type { realFares, WeeklyCapDifference } from "../core/weekly-cap.ts";
import { currentWeekNote, untilFreeText } from "../display/current-week.ts";
import { splitCostText } from "../display/cards.ts";
import {
  fareCapDescription,
  fareCapLength,
  HALF_FARE_NOTE,
  PASS_NOTE,
} from "../display/fare-cap-text.ts";
import {
  cardName,
  formatCount,
  formatDate,
  formatHour,
  formatMoney,
  formatPercent,
  formatPerRide,
  formatRatio,
  formatTime,
  modeName,
  WEEKDAYS,
} from "../display/format.ts";
import { halfFareText } from "../display/half-fares.ts";
import { excludedText } from "./cards.ts";
import { type Column, Layout, type Output, type Row } from "./layout.ts";
import { type TrendChoice, type Trends, trendsText } from "./trends-text.ts";
import { type WeekChoice, type Weeks, weeksText } from "./weeks-text.ts";

const LABEL: Column = {};
const NUMBER: Column = { align: "right" };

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

function overview(
  layout: Layout,
  summary: Summary,
  excluded: readonly string[],
): string {
  const without = excludedText(excluded);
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
    without === null ? [] : layout.note(without),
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
        ...(summary.halfFareRides > 0
          ? [
              {
                cells: [
                  "Saved by half fares",
                  layout.style("green", formatMoney(summary.halfFareSaved)),
                  "",
                ],
              },
            ]
          : []),
      ],
    ),
    summary.halfFareRides > 0
      ? layout.note(halfFareText(summary.halfFareRides))
      : [],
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

function currentWeek(
  layout: Layout,
  summary: Summary,
  today: LocalDate,
): string {
  const { currentWeeks } = summary;
  return layout.section(
    "This week's cap",
    currentWeeks.length === 0
      ? []
      : layout.table(
          [
            LABEL,
            { header: "Spent", align: "right" },
            { header: "Cap", align: "right" },
            { header: "Until free", align: "right" },
            { header: "Last day" },
          ],
          currentWeeks.map((week) => ({
            cells: [
              cardName(week.card),
              formatMoney(week.spent),
              formatMoney(week.cap),
              week.ridesUntilFree === 0
                ? layout.style("green", untilFreeText(week))
                : untilFreeText(week),
              formatDate(week.end),
            ],
          })),
        ),
    layout.note(currentWeekNote(summary, today)),
  );
}

function rideTimes(layout: Layout, summary: Summary): string {
  return layout.section(
    "When you ride",
    layout.heatmap(
      countByHour(summary.rides).map((values, day) => ({
        label: WEEKDAYS[day] ?? "",
        values,
      })),
      formatHour,
    ),
    layout.note("Subway and bus rides, without transfers."),
  );
}

/** Only if there's more than one card. */
function cards(layout: Layout, summary: Summary): string[] {
  const { cards, splitCost } = cardsIn(summary);
  if (cards.length < 2) {
    return [];
  }
  return [
    layout.section(
      "By card",
      layout.table(
        [
          { header: "" },
          { header: "Rides", align: "right" },
          { header: "Capped", align: "right" },
          { header: "Paid", align: "right" },
        ],
        cards.map(({ card, rides, weeksCapped, totalFare }) => ({
          cells: [
            cardName(card),
            formatCount(rides),
            formatCount(weeksCapped),
            formatMoney(totalFare),
          ],
          bar: totalFare,
        })),
      ),
      layout.note(splitCostText(splitCost)),
    ),
  ];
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
  { fareCaps: results, rideChange, changedFares }: SummaryOptions,
): string {
  const rideCount = results[0]?.rides ?? 0;
  const baseline = changedFares?.fare ?? summary.rideFare;
  function comparison(cost: Cents): string {
    const text = formatMoney(cost - baseline);
    if (cost === baseline) {
      return text;
    }
    return cost > baseline
      ? layout.style("red", `+${text}`)
      : layout.style("green", text);
  }
  const hasBreakEven = results.filter(
    ({ breakEvenRides }) => breakEvenRides !== null,
  );
  const compared = changedFares ? "vs. real caps" : "vs. paid";
  return layout.section(
    "Fare caps",
    layout.table(
      [
        { header: "Fare and cap" },
        { header: "Reached", align: "right" },
        { header: "Per ride", align: "right" },
        { header: "Cost", align: "right" },
        { header: compared, align: "right" },
      ],
      [
        {
          cells: [
            changedFares ? "Real fares and caps" : "What you paid",
            formatCount(changedFares?.weeksCapped ?? summary.weeksCapped),
            formatPerRide(baseline, rideCount),
            formatMoney(baseline),
            "",
          ],
          bar: baseline,
        },
        ...results.map(({ cap, cappedFare, capsHit }) => ({
          cells: [
            fareCapDescription(cap),
            cap.cap === null ? "" : formatCount(capsHit),
            formatPerRide(cappedFare, rideCount),
            formatMoney(cappedFare),
            comparison(cappedFare),
          ],
          bar: cappedFare,
        })),
      ],
    ),
    layout.note(
      "What your subway and bus rides would have cost with other caps, without transfers.",
    ),
    summary.halfFareRides > 0 ? layout.note(HALF_FARE_NOTE) : [],
    results.some(({ cap }) => cap.isPass) ? layout.note(PASS_NOTE) : [],
    rideChange === 0
      ? []
      : layout.note(
          `This is an estimate for ${Math.abs(rideChange)}% ${rideChange > 0 ? "more" : "fewer"} rides, spread evenly over the days you rode.`,
        ),
    layout.table(
      [{ header: "Fare and cap" }, { header: "Worth it from" }],
      hasBreakEven.map(({ cap, breakEvenRides }) => ({
        cells: [
          fareCapDescription(cap),
          `${formatCount(breakEvenRides ?? 0)} rides in ${fareCapLength(cap)}`,
        ],
      })),
    ),
    layout.note(
      `${rideChange === 0 ? "You averaged" : "That averages"} ${formatRatio(rideCount * 7, summary.days)} rides a week.`,
    ),
  );
}

export interface SummaryOptions {
  readonly today: LocalDate;
  readonly futureCard: boolean;
  /** With the rides changed by `rideChange`. */
  readonly fareCaps: readonly FareCapResult[];
  /** In percent. */
  readonly rideChange: number;
  /** What the changed rides would really cost, or `null` if they're the same as the actual ones. */
  readonly changedFares: ReturnType<typeof realFares> | null;
  readonly trends: Trends;
  readonly shownTrends: TrendChoice;
  readonly weeks: Weeks;
  readonly shownWeeks: WeekChoice;
  /** The cards that were left out. */
  readonly excluded: readonly string[];
}

export function summaryText(
  summary: Summary,
  options: SummaryOptions,
  output: Output,
): string {
  const layout = new Layout(output);
  return [
    overview(layout, summary, options.excluded),
    rides(layout, summary),
    money(layout, summary),
    rideTimes(layout, summary),
    ...cards(layout, summary),
    ...trendsText(layout, options.trends, options.shownTrends),
    ...weeksText(layout, options.weeks, options.shownWeeks),
    currentWeek(layout, summary, options.today),
    weeklyCap(layout, summary),
    ...(options.futureCard ? [futureCard(layout, summary)] : []),
    fareCaps(layout, summary, options),
  ].join("\n");
}
