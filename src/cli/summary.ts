import {
  changeRides,
  COMPARED_CAPS,
  FARE_CAP_PRESETS,
  type FareCap,
  simulateFareCap,
} from "../core/fare-cap.ts";
import { summarize } from "../core/summary.ts";
import {
  dateOf,
  type LocalDate,
  newYorkTime,
  parseLocalDate,
} from "../core/time.ts";
import { trends } from "../core/trends.ts";
import { capWeeks, realFares } from "../core/weekly-cap.ts";
import {
  FARE_CAP_EXAMPLES,
  fareCapText,
  parseFareCap,
} from "../display/fare-cap-text.ts";
import { WEEKDAY_NAMES } from "../display/format.ts";
import { CARD_OPTIONS, chooseCards } from "./cards.ts";
import { type Command, parseArguments } from "./command.ts";
import { UsageError } from "./errors.ts";
import { readFiles } from "./files.ts";
import { findFiles, FOLDER_OPTION } from "./folder.ts";
import { summaryJson } from "./json.ts";
import { summaryText } from "./text.ts";
import { TREND_CHOICES, type TrendChoice } from "./trends-text.ts";
import { WEEK_CHOICES, type WeekChoice } from "./weeks-text.ts";

function parseFareCaps(text: string): FareCap[] {
  if (text === "presets") {
    return FARE_CAP_PRESETS.map(({ cap }) => cap);
  }
  const cap = parseFareCap(text);
  if (cap === null) {
    const examples = FARE_CAP_EXAMPLES.map((example) => `'${example}'`);
    throw new UsageError(
      `invalid --fare-cap: ${JSON.stringify(text)}, expected presets, or something like ${examples.join(", ")}`,
    );
  }
  return [cap];
}

/** The most that rides can be changed by, in percent. */
const MAX_RIDE_CHANGE = 300;

function parseRideChange(text: string): number {
  const change = Number(/^([+-]?\d{1,3})%$/.exec(text)?.[1] ?? NaN);
  if (!(change > -100 && change <= MAX_RIDE_CHANGE)) {
    throw new UsageError(
      `invalid --ride-change: ${JSON.stringify(text)}, expected something like +20% or -20%, up to +${MAX_RIDE_CHANGE}%`,
    );
  }
  return change;
}

function parseDate(option: string, text: string | undefined): LocalDate | null {
  if (text === undefined) {
    return null;
  }
  const date = parseLocalDate(text);
  if (date === null) {
    throw new UsageError(
      `invalid ${option}: ${JSON.stringify(text)}, expected a date like 2026-01-31`,
    );
  }
  return date;
}

function parseTrendChoice(text: string): TrendChoice {
  const choice = TREND_CHOICES.find((choice) => choice === text);
  if (choice === undefined) {
    throw new UsageError(
      `invalid --trends: ${JSON.stringify(text)}, expected ${TREND_CHOICES.join(", ")}`,
    );
  }
  return choice;
}

function parseWeekChoice(text: string): WeekChoice {
  const choice = WEEK_CHOICES.find((choice) => choice === text);
  if (choice === undefined) {
    throw new UsageError(
      `invalid --weeks: ${JSON.stringify(text)}, expected ${WEEK_CHOICES.join(", ")}`,
    );
  }
  return choice;
}

/** Days since Monday. */
function parseWeekStart(text: string): number {
  const day = WEEKDAY_NAMES.findIndex(
    (name) => name.toLowerCase() === text.toLowerCase(),
  );
  if (day === -1) {
    throw new UsageError(
      `invalid --week-start: ${JSON.stringify(text)}, expected a day like monday or sunday`,
    );
  }
  return day;
}

export const summaryCommand: Command = async (args, output) => {
  const { values, positionals } = parseArguments(args, {
    ...FOLDER_OPTION,
    ...CARD_OPTIONS,
    from: { type: "string" },
    to: { type: "string" },
    trends: { type: "string", default: "main" },
    weeks: { type: "string", default: "none" },
    "week-start": { type: "string", default: "monday" },
    "fare-cap": { type: "string", multiple: true, default: [] },
    "ride-change": { type: "string", default: "0%" },
    "future-card": { type: "boolean", default: false },
    json: { type: "boolean", default: false },
  });
  const otherCaps = values["fare-cap"].flatMap(parseFareCaps);
  const rideChange = parseRideChange(values["ride-change"]);
  const shownTrends = parseTrendChoice(values.trends);
  const shownWeeks = parseWeekChoice(values.weeks);
  const weekStart = parseWeekStart(values["week-start"]);

  const range = {
    from: parseDate("--from", values.from),
    to: parseDate("--to", values.to),
  };
  if (range.from && range.to && range.from > range.to) {
    throw new UsageError(`--from ${range.from} is after --to ${range.to}`);
  }

  const paths = await findFiles(positionals, values.folder);
  const files = await readFiles(paths);
  const { exports, excluded } = await chooseCards(
    files.flatMap((file) => file.exports),
    values,
  );
  const summary = summarize(exports, range);
  const changedRides = changeRides(summary.allRides, rideChange);
  // The presets have some of the ones that are always there.
  const caps = new Map(
    [...COMPARED_CAPS, ...otherCaps].map((cap) => [fareCapText(cap), cap]),
  );
  const fareCaps = [...caps.values()].map((cap) =>
    simulateFareCap(changedRides, cap, range),
  );
  const options = {
    futureCard: values["future-card"],
    today: dateOf(newYorkTime(Date.now())),
    fareCaps,
    rideChange,
    changedFares: rideChange === 0 ? null : realFares(changedRides, range),
    trends: {
      years: trends(summary, "year"),
      months: trends(summary, "month"),
    },
    shownTrends,
    weeks: {
      calendar: trends(summary, "week", weekStart),
      start: weekStart,
      cap: capWeeks(summary.allRides, summary.allPeriods, summary),
    },
    shownWeeks,
    excluded,
  };
  return {
    text: values.json
      ? summaryJson(summary, options)
      : summaryText(summary, options, output),
  };
};
