#!/usr/bin/env bun
import { parseArgs } from "node:util";

import { ReferenceConflictError } from "../core/combine.ts";
import { type Export, ExportError, readExports } from "../core/export.ts";
import { type FareCap, simulateFareCap } from "../core/fare-cap.ts";
import { UnknownFareError } from "../core/fares.ts";
import { NoTripsError, summarize } from "../core/summary.ts";
import { type LocalDate, parseLocalDate } from "../core/time.ts";
import { trends } from "../core/trends.ts";
import { summaryJson } from "./json.ts";
import type { Output } from "./layout.ts";
import { summaryText } from "./text.ts";
import { TREND_CHOICES, type TrendChoice } from "./trends-text.ts";

const USAGE = `\
Usage: omny summary [options] <files...>

Summarize your OMNY trip history.

<files> are exports from omny.info: zips, .csvs, or a mix.
They can overlap and be in any order, and a zip can have several exports in it.

Options:
  --from YYYY-MM-DD          Leave out trips before this day.
  --to YYYY-MM-DD            Leave out trips after this day.
  --trends main|all|none     Which graphs of each year and month to show.
                             The default is main: rides, what you paid,
                             and the fare per ride.
  --fare-cap '$123/45 days'  Also show what another cap would have cost,
                             using the fare on each trip's date.
                             Can be given more than once.
  --future-card              Also show what 5% back, plus $5 back for each
                             capped week, would have saved.
  --json                     Print the data for other programs, with money in cents.
  -h, --help                 Show this help.

Colors and bars are only used in a terminal. Set $NO_COLOR to turn colors off there too.
`;

const COMPARED_CAPS: readonly FareCap[] = [
  { days: 7, cap: 3400, fare: 290 },
  { days: 30, cap: 13200, fare: 290 },
  { days: 7, cap: 3500, fare: 300 },
];

/** Wrong arguments, so point to the help. */
class UsageError extends Error {
  override name = "UsageError";
}

/** Something wrong with the files, already described for the user. */
class InputError extends Error {
  override name = "InputError";
}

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

function parseArguments(args: string[]) {
  try {
    return parseArgs({
      args,
      allowPositionals: true,
      options: {
        from: { type: "string" },
        to: { type: "string" },
        trends: { type: "string", default: "main" },
        "fare-cap": { type: "string", multiple: true, default: [] },
        "future-card": { type: "boolean", default: false },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });
  } catch (error) {
    // `parseArgs` throws a `TypeError` for unknown options and missing values.
    if (error instanceof TypeError) {
      throw new UsageError(error.message, { cause: error });
    }
    throw error;
  }
}

async function readFile(path: string): Promise<Export[]> {
  let bytes;
  try {
    bytes = await Bun.file(path).bytes();
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new ExportError(path, `can't be read: ${reason}`, { cause: error });
  }
  return readExports(path, bytes);
}

/** Read every file before failing, so all of the bad ones are listed at once. */
async function readFiles(paths: readonly string[]): Promise<Export[]> {
  const results = await Promise.allSettled(paths.map(readFile));
  const exports: Export[] = [];
  const problems: string[] = [];
  for (const result of results) {
    if (result.status === "fulfilled") {
      exports.push(...result.value);
    } else if (result.reason instanceof ExportError) {
      problems.push(result.reason.message);
    } else {
      throw result.reason;
    }
  }
  if (problems.length > 0) {
    throw new InputError(problems.join("\n"));
  }
  return exports;
}

async function main(args: string[]): Promise<string> {
  const { values, positionals } = parseArguments(args);
  if (values.help) {
    return USAGE;
  }
  const [command, ...paths] = positionals;
  if (command === undefined) {
    throw new UsageError("missing a command");
  }
  if (command !== "summary") {
    throw new UsageError(`unknown command: ${command}`);
  }
  if (paths.length === 0) {
    throw new UsageError("missing files to summarize");
  }
  const otherCaps = values["fare-cap"].map(parseFareCap);
  const shownTrends = parseTrendChoice(values.trends);

  const range = {
    from: parseDate("--from", values.from),
    to: parseDate("--to", values.to),
  };
  if (range.from && range.to && range.from > range.to) {
    throw new UsageError(`--from ${range.from} is after --to ${range.to}`);
  }

  const summary = summarize(await readFiles(paths), range);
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
  return values.json
    ? summaryJson(summary, options)
    : summaryText(summary, options, detectOutput());
}

function detectOutput(): Output {
  const { isTTY, columns } = process.stdout;
  const { NO_COLOR, TERM } = Bun.env;
  return {
    // A terminal that doesn't say how wide it is has 0 columns.
    width: isTTY ? columns || 80 : null,
    color: isTTY && !NO_COLOR && TERM !== "dumb",
  };
}

try {
  await Bun.write(Bun.stdout, await main(process.argv.slice(2)));
} catch (error) {
  if (error instanceof UsageError) {
    console.error(
      `${error.message}\n\nRun \`omny --help\` to see how to use it.`,
    );
    process.exitCode = 2;
  } else if (
    error instanceof InputError ||
    error instanceof NoTripsError ||
    error instanceof ReferenceConflictError ||
    error instanceof UnknownFareError
  ) {
    console.error(error.message);
    process.exitCode = 1;
  } else {
    throw error;
  }
}
