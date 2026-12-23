/** Made-up trips and exports. Never put real ones in here. */
import { crc32, deflateRawSync } from "node:zlib";

import { type Export, readExports, type Trip } from "../src/core/export.ts";
import type { Cents } from "../src/core/money.ts";
import { parseTripTime } from "../src/core/time.ts";

const HEADER =
  "Reference,Transit Account #,Trip Time,Mode,Product Type,Fare Amount ($)";

const FREE_TRIP = "Free Trip – Weekly Fare Cap";

/** `time` is written as is, so it can be in either format. */
export interface TripRow {
  time: string;
  fare: Cents;
  card?: string;
  mode?: string;
  productType?: string;
  reference?: string;
}

export function csv(rows: readonly TripRow[]): string {
  const lines = rows.map((row) => {
    const { time, fare, card = "CARD-A", mode = "Subway" } = row;
    const reference = row.reference ?? `REF ${card} ${time}`;
    const productType = row.productType ?? (fare === 0 ? FREE_TRIP : "PAYGO");
    const dollars = `$${(fare / 100).toFixed(2)}`;
    return [reference, card, time, mode, productType, dollars].join(",");
  });
  // An export without trips has a blank line instead.
  return `${[HEADER, ...(lines.length > 0 ? lines : [""])].join("\n")}\n`;
}

export function trip(row: TripRow): Trip {
  const time = parseTripTime(row.time);
  if (time === null) {
    throw new Error(`invalid time in a test: ${row.time}`);
  }
  const { fare, card = "CARD-A", mode = "Subway" } = row;
  return {
    reference: row.reference ?? `REF ${card} ${row.time}`,
    card,
    time,
    mode,
    productType: row.productType ?? (fare === 0 ? FREE_TRIP : "PAYGO"),
    fare,
  };
}

/** One card's rides, as `["2025-03-03 08:00", 290]`. */
export function rides(...rows: (readonly [string, Cents])[]): Trip[] {
  return rows.map(([time, fare]) => trip({ time: `${time}:00`, fare }));
}

export function bytes(text: string): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(text);
}

export interface ZipFile {
  name: string;
  contents: string | Uint8Array;
  /** In UTC, as `YYYY-MM-DDTHH:MM:SSZ`. */
  modified?: string;
  stored?: boolean;
}

export function zip(files: readonly ZipFile[]): Uint8Array<ArrayBuffer> {
  const local: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const file of files) {
    const contents = Buffer.from(file.contents);
    const data = file.stored ? contents : deflateRawSync(contents);
    const name = Buffer.from(file.name);
    const modified = new Date(file.modified ?? "2030-01-01T00:00:00Z");

    // What the local header and directory have in common.
    const shared = Buffer.alloc(26);
    shared.writeUInt16LE(20, 0);
    shared.writeUInt16LE(file.stored ? 0 : 8, 4);
    shared.writeUInt16LE(
      (modified.getUTCHours() << 11) |
        (modified.getUTCMinutes() << 5) |
        (modified.getUTCSeconds() >> 1),
      6,
    );
    shared.writeUInt16LE(
      ((modified.getUTCFullYear() - 1980) << 9) |
        ((modified.getUTCMonth() + 1) << 5) |
        modified.getUTCDate(),
      8,
    );
    shared.writeUInt32LE(crc32(contents), 10);
    shared.writeUInt32LE(data.length, 14);
    shared.writeUInt32LE(contents.length, 18);
    shared.writeUInt16LE(name.length, 22);

    const directoryEnd = Buffer.alloc(14);
    directoryEnd.writeUInt32LE(offset, 10);
    directory.push(
      Buffer.from("PK\x01\x02\x14\x00", "latin1"),
      shared,
      directoryEnd,
      name,
    );
    const entry = [Buffer.from("PK\x03\x04", "latin1"), shared, name, data];
    local.push(...entry);
    offset += Buffer.concat(entry).length;
  }

  const end = Buffer.alloc(22);
  end.write("PK\x05\x06", "latin1");
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(Buffer.concat(directory).length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...local, ...directory, end]));
}

/** `from` and `to` are dates, with `from` the later one, as in OMNY's. */
export function meta(from: string, to: string): string {
  return `From: ${from} 00:00:00\nTo: ${to} 00:00:00 \n Card filter(s): All travel cards.\n`;
}

export interface OmnyZip {
  from: string;
  to: string;
  made?: string;
  rows: readonly TripRow[];
}

/** A zip like the ones OMNY makes. */
export function omnyZip({ from, to, made, rows }: OmnyZip) {
  const modified = made === undefined ? {} : { modified: made };
  return zip([
    { name: "trip_history.csv", contents: csv(rows), ...modified },
    { name: "meta.txt", contents: meta(from, to), ...modified },
  ]);
}

export async function readOne(
  contents: Uint8Array<ArrayBuffer>,
): Promise<Export> {
  const [first, ...others] = await readExports("test", contents);
  if (!first || others.length > 0) {
    throw new Error("expected one export");
  }
  return first;
}

export function readCsv(rows: readonly TripRow[]): Promise<Export> {
  return readOne(bytes(csv(rows)));
}
