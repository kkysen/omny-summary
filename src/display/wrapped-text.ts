import { divideRounded } from "../core/money.ts";
import type {
  CalendarWeek,
  DateSpan,
  StyleShare,
  Wrapped,
} from "../core/wrapped.ts";
import { type LocalDate, type LocalTime, weekday } from "../core/time.ts";
import {
  formatCount,
  formatDate,
  formatHour,
  formatMoney,
  formatPercent,
  formatPerRide,
  formatRatio,
  formatTimeInText,
  MONTHS,
  WEEKDAYS,
} from "./format.ts";

/** One thing about the year. */
export interface Fact {
  readonly name: string;
  readonly value: string;
  readonly detail: string;
}

export interface FactGroup {
  readonly title: string;
  readonly facts: readonly Fact[];
}

export const STYLE_REASONS: Record<StyleShare["name"], string> = {
  "Night Owl": "from 10 PM to 5 AM",
  "Early Bird": "from 5 AM to 8 AM",
  Commuter: "on weekdays from 7 to 10 AM or 4 to 7 PM",
  "Weekend Rider": "on weekends",
  "Bus Fan": "on buses",
};

function plural(count: number, noun: string): string {
  return `${formatCount(count)} ${count === 1 ? noun : `${noun}s`}`;
}

/** Without the year, since it's always the same one. */
function shortDate(date: LocalDate): string {
  return `${MONTHS[Number(date.slice(5, 7)) - 1]} ${Number(date.slice(8))}`;
}

function dayName(date: LocalDate): string {
  return `${WEEKDAYS[weekday(date)]}, ${shortDate(date)}`;
}

function spanText({ from, to }: DateSpan): string {
  return from === to
    ? shortDate(from)
    : `${shortDate(from)} to ${shortDate(to)}`;
}

/** Only if a day doesn't start at midnight. */
function dayStartText({ dayStart }: Wrapped): string {
  return dayStart === 0
    ? ""
    : `, where a day starts at ${formatHour(dayStart)}`;
}

function weekOf({ monday }: CalendarWeek): string {
  return `week of ${shortDate(monday)}`;
}

/** Only as exact as what's worth reading: hours, and days once there are any. */
function durationText(start: LocalTime, end: LocalTime): string {
  const ms =
    Date.parse(`${end.replace(" ", "T")}Z`) -
    Date.parse(`${start.replace(" ", "T")}Z`);
  const hours = Math.max(1, Math.round(ms / (60 * 60 * 1000)));
  const days = Math.floor(hours / 24);
  return [
    ...(days > 0 ? [plural(days, "day")] : []),
    ...(hours % 24 > 0 || days === 0 ? [plural(hours % 24, "hour")] : []),
  ].join(" ");
}

function change(now: number, before: number, less: string): string {
  if (now === before) {
    return "the same";
  }
  return before === 0
    ? "up from none"
    : `${formatPercent(Math.abs(now - before), before)} ${now > before ? "more" : less}`;
}

/** `2026 so far` or `2026`. */
export function wrappedTitle({ year, isSoFar }: Wrapped): string {
  return `Your ${year}${isSoFar ? " so far" : ""}`;
}

/** What's missing from the year, so low numbers aren't mistaken for few rides. */
export function missingText({ missing, year }: Wrapped): string | null {
  if (missing.length === 0) {
    return null;
  }
  const days = missing.reduce((total, span) => total + span.days, 0);
  const shown = missing.slice(0, 3).map(spanText);
  const others = missing.length - shown.length;
  return `Your exports are missing ${plural(days, "day")} of ${year}, so the real numbers are higher: ${shown.join("; ")}${others > 0 ? `; and ${plural(others, "other gap")}` : ""}.`;
}

/** The groups of facts, in the order to show them. Ones that there's nothing for are left out. */
export function wrappedFacts(wrapped: Wrapped): FactGroup[] {
  const { summary, days, busiestDay, busiestWeek, busiestMonth } = wrapped;
  const { ridingStreak, restStreak, topHour, earliest, latest } = wrapped;
  const { cheapestWeek, priciestWeek, bestCap, fastestCap } = wrapped;
  const { usualCapDay, lastYear } = wrapped;
  const rides = summary.rides.length;
  const fact = (name: string, value: string, detail = ""): Fact => ({
    name,
    value,
    detail,
  });

  const groups: FactGroup[] = [
    {
      title: "Your rides",
      facts: [
        fact(
          "Rides",
          formatCount(rides),
          `on ${plural(wrapped.calendar.filter((day) => day.rides).length, "day")}`,
        ),
        fact(
          "Per day",
          formatRatio(rides, days),
          `over ${plural(days, "day")}`,
        ),
        ...(busiestDay
          ? [
              fact(
                "Busiest day",
                dayName(busiestDay.date),
                `${plural(busiestDay.rides, "ride")}${dayStartText(wrapped)}`,
              ),
            ]
          : []),
        ...(busiestWeek
          ? [
              fact(
                "Busiest week",
                spanText(busiestWeek),
                `${plural(busiestWeek.rides, "ride")}${dayStartText(wrapped)}`,
              ),
            ]
          : []),
        ...(busiestMonth
          ? [
              fact(
                "Busiest month",
                MONTHS[busiestMonth.month] ?? "",
                plural(busiestMonth.rides, "ride"),
              ),
            ]
          : []),
        ...(ridingStreak
          ? [
              fact(
                "Longest streak",
                plural(ridingStreak.days, "day"),
                spanText(ridingStreak),
              ),
            ]
          : []),
        ...(restStreak
          ? [
              fact(
                "Longest break",
                plural(restStreak.days, "day"),
                spanText(restStreak),
              ),
            ]
          : []),
      ],
    },
    {
      title: "When you rode",
      facts: [
        ...(topHour
          ? [
              fact(
                "Favorite hour",
                formatHour(topHour.hour),
                plural(topHour.rides, "ride"),
              ),
            ]
          : []),
        fact(
          "Late-night rides",
          formatCount(wrapped.lateNightRides),
          "from midnight to 5 AM",
        ),
        ...(earliest
          ? [fact("Earliest ride", clockText(earliest), dateText(earliest))]
          : []),
        ...(latest
          ? [fact("Latest ride", clockText(latest), dateText(latest))]
          : []),
      ],
    },
    {
      title: "Money",
      facts: [
        fact(
          "Paid",
          formatMoney(summary.totalFare),
          `for ${plural(summary.trips.length, "trip")}`,
        ),
        fact(
          "Per ride",
          formatPerRide(summary.rideFare, rides),
          "on the subway and buses",
        ),
        ...(cheapestWeek
          ? [
              fact(
                "Cheapest week",
                formatMoney(cheapestWeek.fare),
                `${plural(cheapestWeek.rides, "ride")}, ${weekOf(cheapestWeek)}`,
              ),
            ]
          : []),
        ...(priciestWeek
          ? [
              fact(
                "Most expensive week",
                formatMoney(priciestWeek.fare),
                `${plural(priciestWeek.rides, "ride")}, ${weekOf(priciestWeek)}`,
              ),
            ]
          : []),
      ],
    },
    {
      title: "Free rides",
      facts: [
        fact(
          "Free rides",
          formatCount(wrapped.freeRides),
          `in ${plural(summary.weeksCapped, "capped week")}`,
        ),
        fact(
          "Saved by the weekly cap",
          formatMoney(summary.fareCapSaved),
          "compared to full fares",
        ),
        ...(bestCap
          ? [
              fact(
                "Best capped week",
                `${formatMoney(bestCap.saved)} saved`,
                `${plural(bestCap.rides, "ride")}, from ${shortDate(dateOnly(bestCap.first))}`,
              ),
            ]
          : []),
        ...(fastestCap
          ? [
              fact(
                "Fastest cap",
                durationText(fastestCap.first, fastestCap.reached),
                `from ${shortDate(dateOnly(fastestCap.first))}`,
              ),
            ]
          : []),
        ...(usualCapDay !== null
          ? [
              fact(
                "Cap usually reached",
                `Day ${usualCapDay} of 7`,
                "counting from the week's first ride",
              ),
            ]
          : []),
      ],
    },
  ];
  if (lastYear) {
    groups.push({
      title: `Compared to ${wrapped.year - 1}`,
      facts: [
        fact(
          "Rides",
          change(lastYear.rides, lastYear.lastRides, "fewer"),
          `${formatCount(lastYear.rides)}, from ${formatCount(lastYear.lastRides)}`,
        ),
        fact(
          "Paid",
          change(lastYear.fare, lastYear.lastFare, "less"),
          `${formatMoney(lastYear.fare)}, from ${formatMoney(lastYear.lastFare)}`,
        ),
        fact(
          "Dates compared",
          plural(lastYear.days, "day"),
          "the ones with data in both years",
        ),
      ],
    });
  }
  return groups;
}

function dateOnly(time: LocalTime): LocalDate {
  return time.slice(0, 10) as LocalDate;
}

function clockText(time: LocalTime): string {
  return formatTimeInText(time).slice(formatDate(dateOnly(time)).length + 1);
}

function dateText(time: LocalTime): string {
  return `on ${dayName(dateOnly(time))}`;
}

/** `a Commuter` or `an Early Bird`. */
export function styleWithArticle({ style }: Wrapped): string {
  return `${/^[AEIOU]/.test(style) ? "an" : "a"} ${style}`;
}

/** Why someone got their style, as a sentence. */
export function styleText({ style, summary, styleShares }: Wrapped): string {
  const share = styleShares.find(({ name }) => name === style);
  return share
    ? `${formatPercent(share.rides, summary.rides.length)} of your rides were ${STYLE_REASONS[share.name]}.`
    : "No one kind of ride stood out.";
}

export interface ShareChoices {
  readonly money: boolean;
  /** Exact dates and times, which could show someone's routine. */
  readonly times: boolean;
}

/** What's on the image to share. */
export function shareFacts(
  wrapped: Wrapped,
  { money, times }: ShareChoices,
): Fact[] {
  const { summary, busiestMonth, busiestDay, ridingStreak, latest } = wrapped;
  const rides = summary.rides.length;
  return [
    {
      name: "a day",
      value: formatRatio(rides, wrapped.days),
      detail: "",
    },
    {
      name: "free rides",
      value: formatCount(wrapped.freeRides),
      detail: "",
    },
    ...(busiestMonth
      ? [
          {
            name: "busiest month",
            value: MONTHS[busiestMonth.month] ?? "",
            detail: "",
          },
        ]
      : []),
    ...(ridingStreak
      ? [
          {
            name: "longest streak",
            value: plural(ridingStreak.days, "day"),
            detail: "",
          },
        ]
      : []),
    ...(money
      ? [
          { name: "paid", value: moneyText(summary.totalFare), detail: "" },
          {
            name: "saved by the cap",
            value: moneyText(summary.fareCapSaved),
            detail: "",
          },
        ]
      : []),
    ...(times && busiestDay && latest
      ? [
          {
            name: "busiest day",
            value: shortDate(busiestDay.date),
            detail: "",
          },
          { name: "latest ride", value: clockText(latest), detail: "" },
        ]
      : []),
  ];
}

/** In whole dollars, which is enough for a picture. */
function moneyText(amount: number): string {
  return `$${formatCount(divideRounded(amount, 100))}`;
}
