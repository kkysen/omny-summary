#!/usr/bin/env bun
import { ReferenceConflictError } from "../core/combine.ts";
import { UnknownFareError } from "../core/fares.ts";
import { NoTripsError } from "../core/summary.ts";
import { cardsCommand } from "./cards.ts";
import type { Command, Result } from "./command.ts";
import { downloadCommand, signOutCommand } from "./download.ts";
import { InputError, UsageError } from "./errors.ts";
import { folderCommand } from "./folder.ts";
import { importCommand } from "./import.ts";
import type { Output } from "./layout.ts";
import { statusCommand } from "./status.ts";
import { summaryCommand } from "./summary.ts";
import { wrappedCommand } from "./wrapped.ts";

const USAGE = `\
Usage: omny <command> [options]

Commands:
  download            Download your whole OMNY history to the folder your exports
                      are kept in, or only what it doesn't have yet.
                      You sign in to OMNY yourself, in a browser window.
                      Use your email and password, which works best.
                      To sign in with Google, use --my-browser.
  summary [files...]  Summarize your OMNY trip history, from the files given,
                      or from the folder your exports are kept in.
  wrapped [files...]  Look back on a year of rides, or this one so far.
  cards [files...]    Show your cards, and choose which ones to leave out,
                      such as ones that other people in your family use.
  import <files...>   Copy exports into that folder, named by their dates.
                      The originals aren't changed.
  status              Show what the exports in the folder cover, and any gaps.
  folder [path]       Show the folder, or use another one from now on.
  sign-out            Delete the browser profile used for downloads,
                      which can stay signed in to OMNY for a while.

Files are exports from omny.info: zips, .csvs, or a mix.
They can overlap and be in any order, and a zip can have several exports in it.

Options:
  --folder <path>            Use this folder, only this time.
  -h, --help                 Show this help.

Options for download:
  --all                      Download everything again, not only what's missing.
                             Use it after adding a card to your OMNY account,
                             since older exports may not have its trips.
  --my-browser               Open the downloads in your normal browser,
                             where you're already signed in to OMNY,
                             then copy them from your downloads folder.
  --browser <path>           Use this browser: Chrome, or one based on it.
                             The default is the first one found.

Options for cards:
  --exclude 1234             Leave out the card whose number ends in this,
                             from now on. Can be given more than once.
  --include 1234             Stop leaving it out.

Options for summary and wrapped:
  --exclude-card 1234        Leave out this card too, only this time.
                             Can be given more than once.
  --all-cards                Don't leave out the ones from \`omny cards\`.

Options for summary:
  --from YYYY-MM-DD          Leave out trips before this day.
  --to YYYY-MM-DD            Leave out trips after this day.
  --trends main|all|none     Which graphs of each year and month to show.
                             The default is main: rides, what you paid,
                             and the fare per ride.
  --weeks calendar|cap|all   Also show each calendar week, each week of
                             the weekly cap, or both.
  --week-start sunday        The day that calendar weeks start on.
                             The default is monday.
  --fare-cap '$123/45 days'  Also show what another cap would have cost,
                             using the fare on each trip's date.
                             Add 'at $2.90' for that fare on every trip,
                             or 'from Monday' for weeks that start then.
                             '$132/30-day pass' is one paid for all at once,
                             and 'no cap' is every trip at its full fare.
                             Can be given more than once.
  --fare-cap presets         Also show the past caps, Reduced Fare,
                             and unlimited MetroCards.
  --ride-change=-20%         Estimate the other caps with fewer or more rides.
  --future-card              Also show what 5% back, plus $5 back for each
                             capped week, would have saved.
  --json                     Print the data for other programs, with money in cents.

Options for wrapped:
  --year YYYY                The year to show. The default is this one,
                             or the newest one with trips.
  --day-start 4              The hour that a day starts at, from 0 to 23,
                             for the busiest day and week. With 4, a ride
                             at 1 AM counts for the day before.
                             The default is 0, which is midnight.

Colors and bars are only used in a terminal. Set $NO_COLOR to turn colors off there too.
`;

const COMMANDS: ReadonlyMap<string, Command> = new Map([
  ["download", downloadCommand],
  ["summary", summaryCommand],
  ["wrapped", wrappedCommand],
  ["cards", cardsCommand],
  ["import", importCommand],
  ["status", statusCommand],
  ["folder", folderCommand],
  ["sign-out", signOutCommand],
]);

async function main([name, ...args]: string[]): Promise<Result> {
  if ([name, ...args].some((arg) => arg === "--help" || arg === "-h")) {
    return { text: USAGE };
  }
  if (name === undefined) {
    throw new UsageError("missing a command");
  }
  const command = COMMANDS.get(name);
  if (command === undefined) {
    throw new UsageError(`unknown command: ${name}`);
  }
  return command(args, detectOutput());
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
  const { text, problems = [] } = await main(process.argv.slice(2));
  await Bun.write(Bun.stdout, text);
  if (problems.length > 0) {
    console.error(problems.join("\n"));
    process.exitCode = 1;
  }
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
