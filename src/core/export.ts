import { parseCsv } from "./csv.ts";
import { type Cents, parseDollars } from "./money.ts";
import {
  earlier,
  type LocalTime,
  newYorkTime,
  parseLocalTime,
  parseTripTime,
  type Period,
} from "./time.ts";
import { isZip, readZip, type ZipEntry, ZipError } from "./zip.ts";

export interface Trip {
  /** An identifier, not a number. */
  readonly reference: string;
  /** The transit account number, an identifier for the card. */
  readonly card: string;
  readonly time: LocalTime;
  readonly mode: string;
  readonly productType: string;
  readonly fare: Cents;
  /** If it's with Fair Fares or Reduced Fare. Exports don't say, so `markHalfFares` finds out. */
  readonly isHalfFare?: boolean;
}

/** A `trip_history.csv` from OMNY. */
export interface Export {
  /** Where it came from, such as `exports.zip/2025/trip_history.csv`. */
  readonly source: string;
  /** In the export's order, which is newest first. Can be empty. */
  readonly trips: readonly Trip[];
  /**
   * The period it covers, which can start before its first trip and end after its last.
   * `null` if it's a `.csv` without the `meta.txt` that says so.
   */
  readonly requested: Period | null;
}

/** A file that isn't a readable export. */
export class ExportError extends Error {
  override name = "ExportError";

  constructor(
    readonly source: string,
    readonly problem: string,
    options?: ErrorOptions,
  ) {
    super(`${source}: ${problem}`, options);
  }
}

const COLUMNS = {
  reference: "Reference",
  card: "Transit Account #",
  time: "Trip Time",
  mode: "Mode",
  productType: "Product Type",
  fare: "Fare Amount ($)",
} as const;

/** Zips can contain zips, but one that contains itself would never end. */
const MAX_ZIP_DEPTH = 4;

/**
 * Read every export in a file, which can be a zip from OMNY, a `.csv` from one,
 * or a zip of any number of either.
 */
export async function readExports(
  source: string,
  bytes: Uint8Array<ArrayBuffer>,
): Promise<Export[]> {
  return readExportsIn(source, bytes, 1);
}

async function readExportsIn(
  source: string,
  bytes: Uint8Array<ArrayBuffer>,
  depth: number,
): Promise<Export[]> {
  if (!isZip(bytes)) {
    return [
      {
        source,
        trips: parseTrips(source, decode(source, bytes)),
        requested: null,
      },
    ];
  }
  if (depth > MAX_ZIP_DEPTH) {
    throw new ExportError(source, "is in too many zips");
  }
  try {
    return await readZippedExports(source, readZip(bytes), depth);
  } catch (error) {
    if (error instanceof ZipError) {
      throw new ExportError(source, error.message, { cause: error });
    }
    throw error;
  }
}

async function readZippedExports(
  source: string,
  allEntries: ZipEntry[],
  depth: number,
): Promise<Export[]> {
  // macOS adds hidden files, such as `__MACOSX/._trip_history.csv`.
  const entries = allEntries.filter(
    ({ name }) => !/(^|\/)(\.|__MACOSX\/)/.test(name),
  );
  const csvs = entries.filter(({ name }) => /\.csv$/i.test(name));
  const exports: Export[] = [];

  for (const entry of entries) {
    const entrySource = `${source}/${entry.name}`;
    if (/\.zip$/i.test(entry.name)) {
      exports.push(
        ...(await readExportsIn(entrySource, await entry.read(), depth + 1)),
      );
    } else if (csvs.includes(entry)) {
      const folder = folderOf(entry);
      const meta = entries.find(({ name }) => name === `${folder}meta.txt`);
      const csvsInFolder = csvs.filter((csv) => folderOf(csv) === folder);
      // With several `.csv`s, there's no way to tell which one a `meta.txt` is for.
      const requested =
        meta && csvsInFolder.length === 1
          ? parseMeta(
              `${source}/${meta.name}`,
              decode(`${source}/${meta.name}`, await meta.read()),
              entry.modified,
            )
          : null;
      const text = decode(entrySource, await entry.read());
      exports.push({
        source: entrySource,
        trips: parseTrips(entrySource, text),
        requested,
      });
    }
  }

  if (exports.length === 0) {
    throw new ExportError(source, "is a zip without a trip_history.csv");
  }
  return exports;
}

function folderOf({ name }: ZipEntry): string {
  return name.slice(0, name.lastIndexOf("/") + 1);
}

function decode(source: string, bytes: Uint8Array): string {
  try {
    // This also removes a byte order mark.
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch (error) {
    throw new ExportError(source, "isn't a zip or a text file", {
      cause: error,
    });
  }
}

/** The period an export covers. */
function parseMeta(source: string, text: string, made: number): Period {
  // `From` is the later one.
  const match = /From: ([-\d]+ [:\d]+)\s+To: ([-\d]+ [:\d]+)/.exec(text);
  const end = parseLocalTime(match?.[1] ?? "");
  const start = parseLocalTime(match?.[2] ?? "");
  if (start === null || end === null) {
    throw new ExportError(source, "doesn't have the dates the export covers");
  }
  // The requested end can be after the export was made.
  return { start, end: earlier(end, newYorkTime(made)) };
}

function parseTrips(source: string, text: string): Trip[] {
  if (/^\s*</.test(text)) {
    throw new ExportError(
      source,
      "is a web page, not an export, so you may have been signed out of OMNY",
    );
  }

  let rows;
  try {
    rows = parseCsv(text);
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new ExportError(source, error.message, { cause: error });
    }
    throw error;
  }
  const [header, ...tripRows] = rows;
  if (!header) {
    throw new ExportError(source, "is empty");
  }

  function indexOf(column: string): number {
    const index = header?.fields.indexOf(column) ?? -1;
    if (index === -1) {
      throw new ExportError(
        source,
        `isn't an OMNY trip history, since it has no "${column}" column`,
      );
    }
    return index;
  }
  const indexes = {
    reference: indexOf(COLUMNS.reference),
    card: indexOf(COLUMNS.card),
    time: indexOf(COLUMNS.time),
    mode: indexOf(COLUMNS.mode),
    productType: indexOf(COLUMNS.productType),
    fare: indexOf(COLUMNS.fare),
  };

  return tripRows.map(({ line, fields }) => {
    if (fields.length !== header.fields.length) {
      throw new ExportError(
        source,
        `line ${line} has ${fields.length} columns, not ${header.fields.length}`,
      );
    }
    function field(column: keyof typeof COLUMNS): string {
      return fields[indexes[column]] ?? "";
    }
    function parsed<T>(
      column: keyof typeof COLUMNS,
      parse: (text: string) => T | null,
    ): T {
      const value = parse(field(column));
      if (value === null) {
        throw new ExportError(
          source,
          `line ${line} has an invalid "${COLUMNS[column]}": ${JSON.stringify(field(column))}`,
        );
      }
      return value;
    }
    return {
      reference: parsed("reference", nonEmpty),
      card: parsed("card", nonEmpty),
      time: parsed("time", parseTripTime),
      mode: field("mode"),
      productType: field("productType"),
      fare: parsed("fare", parseDollars),
    };
  });
}

function nonEmpty(text: string): string | null {
  return text || null;
}
