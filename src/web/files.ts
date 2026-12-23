import { combineTrips, ReferenceConflictError } from "../core/combine.ts";
import { type Export, ExportError, readExports } from "../core/export.ts";
import { fareRulesOn, UnknownFareError } from "../core/fares.ts";
import { dateOf, earlier, later, type Period } from "../core/time.ts";

/** A file as it was dropped in, before it's read. */
export interface RawFile {
  readonly name: string;
  readonly bytes: Uint8Array<ArrayBuffer>;
}

/** A file that was read. It has either exports or a problem. */
export interface LoadedFile extends RawFile {
  /** Names can be the same, so this tells files apart. */
  readonly id: number;
  readonly exports: readonly Export[];
  /** Why it can't be used, for after its name. */
  readonly problem: string | null;
}

export interface CheckedFiles {
  /** With the problems from comparing them to each other too. */
  readonly files: readonly LoadedFile[];
  /** From the files without problems. */
  readonly exports: readonly Export[];
}

let lastId = 0;

/** What's wrong, without the name of the file, since that's next to it. */
function problemOf(name: string, error: unknown): string {
  if (error instanceof ExportError) {
    const inside = error.source.startsWith(`${name}/`)
      ? `${error.source.slice(name.length + 1)} in it `
      : "";
    return `${inside}${error.problem}`;
  }
  if (error instanceof UnknownFareError) {
    return `has a trip with a wrong date: ${error.message}`;
  }
  // Show it anyway, so that one file can't stop the others.
  console.error(error);
  return `can't be read: ${error instanceof Error ? error.message : String(error)}`;
}

/** Read a file. If it's bad, that's in its `problem`, so this never fails. */
export async function loadFile(
  name: string,
  read: () => Promise<Uint8Array<ArrayBuffer>>,
): Promise<LoadedFile> {
  const id = ++lastId;
  let bytes = new Uint8Array();
  try {
    bytes = await read();
    const exports = await readExports(name, bytes);
    for (const { time } of exports.flatMap(({ trips }) => trips)) {
      // Fail now, not when it's combined with the others.
      fareRulesOn(dateOf(time));
    }
    return { id, name, bytes, exports, problem: null };
  } catch (error) {
    return { id, name, bytes, exports: [], problem: problemOf(name, error) };
  }
}

function hasSameBytes(a: RawFile, b: RawFile): boolean {
  return (
    a.bytes.length === b.bytes.length &&
    a.bytes.every((byte, i) => byte === b.bytes[i])
  );
}

/** Add files, except for copies of ones already there. */
export function addFiles(
  files: readonly LoadedFile[],
  added: readonly LoadedFile[],
): LoadedFile[] {
  const all = [...files];
  for (const file of added) {
    const isCopy =
      file.problem === null && all.some((other) => hasSameBytes(file, other));
    // Trying a bad file again replaces it.
    const sameBad = all.findIndex(
      (other) => other.problem !== null && other.name === file.name,
    );
    if (sameBad !== -1) {
      all[sameBad] = file;
    } else if (!isCopy) {
      all.push(file);
    }
  }
  return all;
}

/** Find the files that can be combined. One that conflicts with those before it is left out. */
export function checkFiles(files: readonly LoadedFile[]): CheckedFiles {
  let exports: readonly Export[] = [];
  const checked = files.map((file): LoadedFile => {
    if (file.problem !== null) {
      return file;
    }
    const combined = [...exports, ...file.exports];
    try {
      combineTrips(combined);
    } catch (error) {
      if (error instanceof ReferenceConflictError) {
        return {
          ...file,
          problem: `doesn't match the files above it: ${error.message}`,
        };
      }
      throw error;
    }
    exports = combined;
    return file;
  });
  return { files: checked, exports };
}

/** From the first to the last date that a file covers, or `null` if it doesn't say and has no trips. */
export function filePeriod({ exports }: LoadedFile): Period | null {
  let period: Period | null = null;
  for (const { requested, trips } of exports) {
    const times = trips.map(({ time }) => time);
    for (const time of [
      ...(requested ? [requested.start, requested.end] : []),
      ...times,
    ]) {
      period = period
        ? { start: earlier(period.start, time), end: later(period.end, time) }
        : { start: time, end: time };
    }
  }
  return period;
}
