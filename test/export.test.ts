import { describe, expect, test } from "bun:test";

import { ExportError, readExports } from "../src/core/export.ts";
import {
  bytes,
  csv,
  meta,
  omnyZip,
  readCsv,
  readOne,
  trip,
  type TripRow,
  zip,
} from "./exports.ts";

const ROWS: TripRow[] = [
  { time: "2025-03-04 18:05:00", fare: 290 },
  { time: "2025-03-04 08:00:00", fare: 850, mode: "Light Rail" },
];

async function errorFrom(contents: Uint8Array<ArrayBuffer>): Promise<string> {
  try {
    await readExports("bad", contents);
  } catch (error) {
    if (error instanceof ExportError) {
      return error.message;
    }
    throw error;
  }
  throw new Error("expected an ExportError");
}

describe("readable files", () => {
  test("a zip from OMNY", async () => {
    const contents = omnyZip({
      from: "2025-03-10",
      to: "2025-03-01",
      made: "2025-04-01T00:00:00Z",
      rows: ROWS,
    });
    expect(await readExports("a.zip", contents)).toEqual([
      {
        source: "a.zip/trip_history.csv",
        trips: ROWS.map(trip),
        requested: {
          start: "2025-03-01 00:00:00",
          end: "2025-03-10 00:00:00",
        },
      },
    ] as never);
  });

  test("a period ends when the export was made, if that's before it was asked to", async () => {
    const { requested } = await readOne(
      omnyZip({
        from: "2025-03-10",
        to: "2025-03-01",
        made: "2025-03-05T02:00:00Z",
        rows: ROWS,
      }),
    );
    expect<string | undefined>(requested?.end).toBe("2025-03-04 21:00:00");
  });

  test("a .csv, which doesn't say what period it covers", async () => {
    const { trips, requested } = await readCsv(ROWS);
    expect(trips).toEqual(ROWS.map(trip));
    expect(requested).toBeNull();
  });

  test("a .csv with a byte order mark and Windows newlines", async () => {
    const text = `\uFEFF${csv(ROWS).replaceAll("\n", "\r\n")}`;
    expect((await readOne(bytes(text))).trips).toEqual(ROWS.map(trip));
  });

  test("columns in another order, with an extra one", async () => {
    const text =
      "New,Fare Amount ($),Trip Time,Mode,Product Type,Transit Account #,Reference\n" +
      "x,$2.90,2025-03-04 08:00:00,Bus,PAYGO,CARD-B,R1\n";
    const expected = trip({
      time: "2025-03-04 08:00:00",
      fare: 290,
      mode: "Bus",
      card: "CARD-B",
      reference: "R1",
    });
    expect((await readOne(bytes(text))).trips).toEqual([expected]);
  });

  test("an export without trips", async () => {
    const contents = omnyZip({
      from: "2020-01-01",
      to: "2019-06-01",
      rows: [],
    });
    expect((await readOne(contents)).trips).toEqual([]);
  });

  test("a zip with zips, folders, and other files in it", async () => {
    const inner = omnyZip({ from: "2025-03-10", to: "2025-03-01", rows: ROWS });
    const contents = zip([
      { name: "2025.zip", contents: inner, stored: true },
      { name: "old/", contents: "", stored: true },
      { name: "old/trip_history.csv", contents: csv(ROWS) },
      { name: "old/meta.txt", contents: meta("2025-03-08", "2025-03-02") },
      { name: "loose/one.csv", contents: csv(ROWS) },
      { name: "loose/two.csv", contents: csv(ROWS) },
      { name: "loose/meta.txt", contents: meta("2025-03-08", "2025-03-02") },
      { name: "notes.txt", contents: "hello" },
      { name: "__MACOSX/old/._trip_history.csv", contents: "junk" },
      { name: "old/._trip_history.csv", contents: "junk" },
    ]);
    const exports = await readExports("all.zip", contents);
    expect(
      exports.map((e) => [e.source, e.trips.length, e.requested?.start]),
    ).toEqual([
      ["all.zip/2025.zip/trip_history.csv", 2, "2025-03-01 00:00:00"],
      ["all.zip/old/trip_history.csv", 2, "2025-03-02 00:00:00"],
      // There's no way to tell which one its `meta.txt` is for.
      ["all.zip/loose/one.csv", 2, undefined],
      ["all.zip/loose/two.csv", 2, undefined],
    ] as never);
  });
});

describe("bad files", () => {
  const good = omnyZip({ from: "2025-03-10", to: "2025-03-01", rows: ROWS });

  test("a sign-in page saved as a zip", async () => {
    expect(
      await errorFrom(bytes("<!DOCTYPE html><title>Sign in</title>")),
    ).toBe(
      "bad: is a web page, not an export, so you may have been signed out of OMNY",
    );
  });

  test("an empty file", async () => {
    expect(await errorFrom(bytes(""))).toBe("bad: is empty");
  });

  test("a zip that was cut off", async () => {
    expect(await errorFrom(good.slice(0, -30))).toBe(
      "bad: isn't a complete zip, so the download may have been cut off",
    );
  });

  test("a zip with a changed byte", async () => {
    const damaged = good.slice();
    damaged[60] = (damaged[60] ?? 0) ^ 0xff;
    expect(await errorFrom(damaged)).toBe(
      "bad: has a damaged trip_history.csv",
    );
  });

  test("a zip whose directory is damaged", async () => {
    const damaged = good.slice();
    new DataView(damaged.buffer).setUint32(
      damaged.length - 6,
      0xfffffff0,
      true,
    );
    expect(await errorFrom(damaged)).toBe("bad: is a damaged zip");
  });

  test("a zip without an export", async () => {
    expect(await errorFrom(zip([{ name: "a.txt", contents: "a" }]))).toBe(
      "bad: is a zip without a trip_history.csv",
    );
    expect(await errorFrom(zip([]))).toBe(
      "bad: is a zip without a trip_history.csv",
    );
  });

  test("a zip with a bad export names the file in it", async () => {
    const contents = zip([{ name: "x/other.csv", contents: "a,b\n1,2\n" }]);
    expect(await errorFrom(contents)).toBe(
      'bad/x/other.csv: isn\'t an OMNY trip history, since it has no "Reference" column',
    );
  });

  test("a meta.txt without dates", async () => {
    const contents = zip([
      { name: "trip_history.csv", contents: csv(ROWS) },
      { name: "meta.txt", contents: "hello" },
    ]);
    expect(await errorFrom(contents)).toBe(
      "bad/meta.txt: doesn't have the dates the export covers",
    );
  });

  test("zips nested too deeply", async () => {
    let contents = good;
    for (let i = 0; i < 5; i++) {
      contents = zip([{ name: "in.zip", contents }]);
    }
    expect(await errorFrom(contents)).toEndWith("in.zip: is in too many zips");
  });

  test("something that isn't text", async () => {
    expect(await errorFrom(Uint8Array.of(0x89, 0x50, 0xff, 0xfe))).toBe(
      "bad: isn't a zip or a text file",
    );
  });

  test("an invalid time, fare, or row names its line", async () => {
    const [header, row = ""] = csv(ROWS).split("\n");
    const withRow = (bad: string) => bytes(`${header}\n${row}\n${bad}\n`);
    expect(await errorFrom(withRow("R,C,soon,Bus,PAYGO,$2.90"))).toBe(
      'bad: line 3 has an invalid "Trip Time": "soon"',
    );
    expect(
      await errorFrom(withRow("R,C,2025-03-04 08:00:00,Bus,PAYGO,free")),
    ).toBe('bad: line 3 has an invalid "Fare Amount ($)": "free"');
    expect(
      await errorFrom(withRow(",C,2025-03-04 08:00:00,Bus,PAYGO,$2.90")),
    ).toBe('bad: line 3 has an invalid "Reference": ""');
    expect(await errorFrom(withRow("R,C"))).toBe(
      "bad: line 3 has 2 columns, not 6",
    );
  });
});
