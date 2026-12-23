#!/usr/bin/env bun
import { parseArgs } from "node:util";

import { ReferenceConflictError } from "../core/combine.ts";
import { type Export, ExportError, readExports } from "../core/export.ts";
import { type FareCap, simulateFareCap } from "../core/fare-cap.ts";
import { UnknownFareError } from "../core/fares.ts";
import { NoTripsError, summarize } from "../core/summary.ts";
import { fareCapText, futureCardText, summaryText } from "./text.ts";

const USAGE = `\
Usage: omny summary [options] <files...>

Summarize your OMNY trip history.

<files> are exports from omny.info: zips, .csvs, or a mix.
They can overlap and be in any order, and a zip can have several exports in it.

Options:
  --fare-cap '$123/45 days'  Also show what another cap would have cost,
                             using the fare on each trip's date.
                             Can be given more than once.
  --future-card              Also show what 5% back, plus $5 back for each
                             capped week, would have saved.
  -h, --help                 Show this help.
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

function parseArguments(args: string[]) {
  try {
    return parseArgs({
      args,
      allowPositionals: true,
      options: {
        "fare-cap": { type: "string", multiple: true, default: [] },
        "future-card": { type: "boolean", default: false },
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

  const summary = summarize(await readFiles(paths));
  const capLines = (caps: readonly FareCap[]) =>
    caps
      .map(
        (cap) =>
          `${fareCapText(summary, simulateFareCap(summary.rides, cap))}\n`,
      )
      .join("");
  return [
    summaryText(summary),
    ...(values["future-card"] ? [futureCardText(summary)] : []),
    capLines(COMPARED_CAPS),
    ...(otherCaps.length > 0 ? [capLines(otherCaps)] : []),
  ].join("\n");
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
