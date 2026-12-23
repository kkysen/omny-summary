import { basename } from "node:path";

import { combineTrips, coveredPeriods, tripPeriod } from "../core/combine.ts";
import { coveredUntil, redundantGroups } from "../core/coverage.ts";
import {
  dateOf,
  daysBetween,
  type LocalTime,
  newYorkTime,
} from "../core/time.ts";
import { type Command, parseArguments } from "./command.ts";
import { UsageError } from "./errors.ts";
import { readFiles } from "./files.ts";
import { findFolder, FOLDER_OPTION, listFolder } from "./folder.ts";
import { formatCount, formatDate, formatTime } from "../display/format.ts";
import { Layout } from "./layout.ts";

function formatAge(until: LocalTime): string {
  const today = dateOf(newYorkTime(Date.now()));
  const days = daysBetween(dateOf(until), today);
  if (days <= 0) {
    return "today";
  }
  return days === 1 ? "yesterday" : `${formatCount(days)} days ago`;
}

/** What the exports in the folder cover, and what's missing. */
export const statusCommand: Command = async (args, output) => {
  const { values, positionals } = parseArguments(args, FOLDER_OPTION);
  if (positionals.length > 0) {
    throw new UsageError("omny status doesn't take files");
  }
  const folder = await findFolder(values.folder);
  const files = await readFiles(await listFolder(folder));
  const layout = new Layout(output);
  if (files.length === 0) {
    return {
      text: layout.section(
        `No exports in ${folder}`,
        layout.note("Add some with `omny import <files>`."),
      ),
    };
  }

  const exports = files.flatMap((file) => file.exports);
  const periods = coveredPeriods(exports);
  const until = coveredUntil(exports);
  const first = periods[0];
  const gaps = periods.slice(1).map(({ start }, i) => {
    const end = periods[i]?.end;
    return `${end ? formatTime(end) : ""} to ${formatTime(start)}`;
  });
  const tripsByFile = files.map((file) =>
    file.exports.flatMap(({ trips }) => trips),
  );
  const redundant = redundantGroups(tripsByFile);

  return {
    text: layout.section(
      `Exports in ${folder}`,
      layout.table(
        [
          { header: "File" },
          { header: "Trips", align: "right" },
          { header: "First" },
          { header: "Last" },
        ],
        files.map(({ path }, i) => {
          const trips = tripsByFile[i] ?? [];
          const period = tripPeriod(trips);
          return {
            cells: [
              `${basename(path)}${redundant.has(i) ? "*" : ""}`,
              formatCount(trips.length),
              period ? formatDate(dateOf(period.start)) : "",
              period ? formatDate(dateOf(period.end)) : "",
            ],
          };
        }),
      ),
      redundant.size > 0
        ? layout.note("* Every trip in it is in the other files too.")
        : [],
      layout.table(
        [{}, {}],
        [
          {
            cells: ["Trips", formatCount(combineTrips(exports).length)],
          },
          ...(first
            ? [{ cells: ["First trip", formatTime(first.start)] }]
            : []),
          ...(gaps.length > 0
            ? gaps.map((gap) => ({
                cells: ["Missing", layout.style("red", gap)],
              }))
            : [
                {
                  cells: [
                    "Missing",
                    "nothing between the first and last trips",
                  ],
                },
              ]),
          ...(until
            ? [
                {
                  cells: [
                    "Up to date as of",
                    `${formatTime(until)}, ${formatAge(until)}`,
                  ],
                },
              ]
            : []),
        ],
      ),
    ),
  };
};
