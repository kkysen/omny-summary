import { basename, join } from "node:path";
import { rm } from "node:fs/promises";

import { combineTrips, ReferenceConflictError } from "../core/combine.ts";
import {
  allPieces,
  downloadUrl,
  missingPieces,
  type Piece,
  pieceProblem,
} from "../core/download.ts";
import { type Export, ExportError, readExports } from "../core/export.ts";
import { addDays, type LocalTime, newYorkTime } from "../core/time.ts";
import {
  allProfiles,
  Browser,
  BrowserClosedError,
  findBrowser,
  profileFor,
} from "./browser.ts";
import { type Command, parseArguments, type Result } from "./command.ts";
import { InputError, messageOf, UsageError } from "./errors.ts";
import { readFiles } from "./files.ts";
import { exportName, findFolder, FOLDER_OPTION, listFolder } from "./folder.ts";
import { makeFolder, writeWhole } from "./settings.ts";
import { formatCount } from "../display/format.ts";
import { Layout, type Output } from "./layout.ts";
import { OmnySite, signInUrl, type Site } from "./omny-site.ts";
import { openMyBrowser } from "./my-browser.ts";
import { formatPiece, Progress, type ReportState } from "./progress.ts";

/** How long to wait before each retry, in milliseconds. */
const RETRY_DELAYS = [2_000, 10_000, 30_000];

interface Download {
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly exports: readonly Export[];
}

/** One piece failed, after any retries. The others can still work. */
class PieceError extends Error {
  override name = "PieceError";
}

export interface DownloadOptions {
  readonly site: Site;
  readonly folder: string;
  readonly pieces: readonly Piece[];
  /** What the folder already has. */
  readonly kept: readonly Export[];
  readonly names: ReadonlySet<string>;
  readonly report: ReportState;
  readonly now?: () => LocalTime;
  readonly sleep?: (ms: number) => Promise<void>;
}

export interface DownloadResult {
  readonly files: number;
  readonly newTrips: number;
  readonly problems: readonly string[];
}

/** Download each piece to the folder, one at a time, to be polite to OMNY. */
export async function downloadPieces({
  site,
  folder,
  pieces,
  kept,
  names: keptNames,
  report,
  now = () => newYorkTime(Date.now()),
  sleep = Bun.sleep,
}: DownloadOptions): Promise<DownloadResult> {
  const names = new Set(keptNames);
  const exports = [...kept];
  let tripCount = combineTrips(exports).length;
  const problems: string[] = [];
  let files = 0;
  let newTrips = 0;

  for (const [i, piece] of pieces.entries()) {
    try {
      const { bytes, exports: downloaded } = await downloadPiece(piece);
      const total = combinedCount([...exports, ...downloaded]);
      const added = total - tripCount;
      const trips = downloaded.flatMap((e) => e.trips).length;
      if (added > 0 || piece.fillsGap) {
        const name =
          exportName(
            { path: "download.zip", bytes, exports: downloaded },
            names,
          ) ??
          `trip_history ${piece.from} to ${addDays(piece.until, -1)} (no trips).zip`;
        await writeWhole(join(folder, name), bytes);
        names.add(name.toLowerCase());
        exports.push(...downloaded);
        files++;
      }
      tripCount = total;
      newTrips += added;
      report(
        piece,
        trips === 0 ? { kind: "empty" } : { kind: "done", trips, added },
      );
    } catch (error) {
      if (error instanceof PieceError) {
        report(piece, { kind: "failed", reason: error.message });
        problems.push(`${formatPiece(piece)}: ${error.message}`);
      } else if (error instanceof BrowserClosedError) {
        const left = pieces.length - i;
        problems.push(
          `${error.message}, with ${left} of ${pieces.length} downloads left`,
        );
        report(piece, { kind: "failed", reason: error.message });
        break;
      } else {
        throw error;
      }
    }
  }
  return { files, newTrips, problems };

  async function downloadPiece(piece: Piece): Promise<Download> {
    for (let tries = 0; ;) {
      report(piece, { kind: "downloading" });
      const result = await tryDownload(piece);
      if (result.kind === "file") {
        return result;
      }
      if (result.kind === "signed-out") {
        report(piece, { kind: "signing-in" });
        await site.waitForSignIn();
        continue;
      }
      const delay = RETRY_DELAYS[tries++];
      if (!result.canRetry) {
        throw new PieceError(result.reason);
      }
      if (delay === undefined) {
        throw new PieceError(`${result.reason}, after ${tries} tries`);
      }
      report(piece, {
        kind: "retrying",
        reason: result.reason,
        at: Date.now() + delay,
      });
      await sleep(delay);
    }
  }

  async function tryDownload(piece: Piece) {
    const reply = await site.download(downloadUrl(piece));
    if (reply.kind !== "file") {
      return reply;
    }
    const { bytes } = reply;
    const bad = (reason: string) =>
      ({ kind: "failed", reason, canRetry: true }) as const;
    try {
      const downloaded = await readExports("OMNY's file", bytes);
      const problem = pieceProblem(piece, downloaded, now());
      return problem === null
        ? ({ kind: "file", bytes, exports: downloaded } as const)
        : bad(problem);
    } catch (error) {
      if (error instanceof ExportError) {
        return bad(error.message);
      }
      throw error;
    }
  }

  function combinedCount(all: readonly Export[]): number {
    try {
      return combineTrips(all).length;
    } catch (error) {
      if (error instanceof ReferenceConflictError) {
        throw new PieceError(
          `it doesn't match the exports already there: ${error.message}`,
          { cause: error },
        );
      }
      throw error;
    }
  }
}

/** Progress is on standard error, so it's not mixed in with the result. */
function progressOutput(): Output {
  const { isTTY, columns } = process.stderr;
  const { NO_COLOR, TERM } = Bun.env;
  return {
    width: isTTY ? columns || 80 : null,
    color: isTTY && !NO_COLOR && TERM !== "dumb",
  };
}

async function openOmny(browser: string | undefined): Promise<Site> {
  const path = await findBrowser(browser);
  return new OmnySite(
    await Browser.open(path, await profileFor(path), signInUrl()),
  );
}

export const downloadCommand: Command = async (args, output) => {
  const { values, positionals } = parseArguments(args, {
    ...FOLDER_OPTION,
    all: { type: "boolean", default: false },
    browser: { type: "string" },
    "my-browser": { type: "boolean", default: false },
  });
  if (positionals.length > 0) {
    throw new UsageError("omny download doesn't take files");
  }
  const folder = await findFolder(values.folder);
  const kept = await readFiles(await listFolder(folder));
  const exports = kept.flatMap((file) => file.exports);
  const pieces = (values.all ? allPieces : missingPieces)(
    exports,
    newYorkTime(Date.now()),
  );
  const site = values["my-browser"]
    ? await openMyBrowser(values.browser)
    : await openOmny(values.browser);
  await makeFolder(folder);
  const progress = new Progress(
    pieces,
    site.signInHelp,
    site.note,
    progressOutput(),
    (text) => void process.stderr.write(text),
  );
  const interrupt = () => {
    progress.stop();
    console.error("Stopped. Run it again to download the rest.");
    void site.close().finally(() => process.exit(130));
  };
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);
  try {
    progress.start();
    const result = await downloadPieces({
      site,
      folder,
      pieces,
      kept: exports,
      names: new Set(kept.map(({ path }) => basename(path).toLowerCase())),
      report: progress.report,
    });
    return summarizeDownload(result, folder, output);
  } finally {
    progress.stop();
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", interrupt);
    await site.close();
  }
};

function summarizeDownload(
  { files, newTrips, problems }: DownloadResult,
  folder: string,
  output: Output,
): Result {
  const layout = new Layout(output);
  const trips = `${formatCount(newTrips)} new ${newTrips === 1 ? "trip" : "trips"}`;
  const title =
    files === 0
      ? `Nothing new for ${folder}`
      : `Saved ${trips} in ${formatCount(files)} ${files === 1 ? "file" : "files"} to ${folder}`;
  const note =
    problems.length > 0
      ? "Not everything was downloaded. Run `omny download` again to get only what's missing."
      : "See it with `omny summary`.";
  return { text: `\n${layout.section(title, layout.note(note))}`, problems };
}

/** Delete the browser profile, which has the OMNY session. */
export const signOutCommand: Command = async (args) => {
  const { positionals } = parseArguments(args, {});
  if (positionals.length > 0) {
    throw new UsageError("omny sign-out doesn't take anything");
  }
  for (const profile of await allProfiles()) {
    await Browser.closeRunning(profile);
    try {
      // Windows can take a moment to let go of a closed browser's files.
      await rm(profile, {
        recursive: true,
        force: true,
        maxRetries: 10,
        retryDelay: 200,
      });
    } catch (error) {
      throw new InputError(
        `${profile}: can't be deleted: ${messageOf(error)}`,
        { cause: error },
      );
    }
  }
  return { text: "Deleted the browser profile that had your OMNY session\n" };
};
