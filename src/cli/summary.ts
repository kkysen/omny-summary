import { type FareCap, simulateFareCap } from "../core/fare-cap.ts";
import { summarize } from "../core/summary.ts";
import { type LocalDate, parseLocalDate } from "../core/time.ts";
import { trends } from "../core/trends.ts";
import { type Command, parseArguments } from "./command.ts";
import { InputError, UsageError } from "./errors.ts";
import { readFiles } from "./files.ts";
import { findFolder, FOLDER_OPTION, listFolder } from "./folder.ts";
import { summaryJson } from "./json.ts";
import { summaryText } from "./text.ts";
import { TREND_CHOICES, type TrendChoice } from "./trends-text.ts";

const COMPARED_CAPS: readonly FareCap[] = [
  { days: 7, cap: 3400, fare: 290 },
  { days: 30, cap: 13200, fare: 290 },
  { days: 7, cap: 3500, fare: 300 },
];

function parseFareCap(text: string): FareCap {
  const match = /^\$(\d+)\/(\d+) days$/.exec(text);
  const cap = Number(match?.[1]) * 100;
  const days = Number(match?.[2]);
  if (!(cap > 0 && days > 0)) {
    throw new UsageError(
      `invalid --fare-cap: ${JSON.stringify(text)}, expected something like '$123/45 days'`,
    );
  }
  return { days, cap, fare: null };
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

/** The files given, or the ones in the folder. */
async function findFiles(
  paths: readonly string[],
  folderOption: string | undefined,
): Promise<readonly string[]> {
  if (paths.length > 0) {
    if (folderOption !== undefined) {
      throw new UsageError("--folder can't be used with files");
    }
    return paths;
  }
  const folder = await findFolder(folderOption);
  const found = await listFolder(folder);
  if (found.length === 0) {
    throw new InputError(
      `no exports in ${folder}, so add some with \`omny import <files>\``,
    );
  }
  return found;
}

export const summaryCommand: Command = async (args, output) => {
  const { values, positionals } = parseArguments(args, {
    ...FOLDER_OPTION,
    from: { type: "string" },
    to: { type: "string" },
    trends: { type: "string", default: "main" },
    "fare-cap": { type: "string", multiple: true, default: [] },
    "future-card": { type: "boolean", default: false },
    json: { type: "boolean", default: false },
  });
  const otherCaps = values["fare-cap"].map(parseFareCap);
  const shownTrends = parseTrendChoice(values.trends);

  const range = {
    from: parseDate("--from", values.from),
    to: parseDate("--to", values.to),
  };
  if (range.from && range.to && range.from > range.to) {
    throw new UsageError(`--from ${range.from} is after --to ${range.to}`);
  }

  const paths = await findFiles(positionals, values.folder);
  const files = await readFiles(paths);
  const summary = summarize(
    files.flatMap((file) => file.exports),
    range,
  );
  const fareCaps = [...COMPARED_CAPS, ...otherCaps].map((cap) =>
    simulateFareCap(summary.allRides, cap, range),
  );
  const options = {
    futureCard: values["future-card"],
    fareCaps,
    trends: {
      years: trends(summary, "year"),
      months: trends(summary, "month"),
    },
    shownTrends,
  };
  return {
    text: values.json
      ? summaryJson(summary, options)
      : summaryText(summary, options, output),
  };
};
