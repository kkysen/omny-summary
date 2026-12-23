import { describe, expect, test } from "bun:test";

import {
  combineTrips,
  coveredPeriods,
  ReferenceConflictError,
} from "../src/core/combine.ts";
import { omnyZip, readCsv, readOne, trip } from "./exports.ts";

const A = { time: "2025-03-03 08:00:00", fare: 290, reference: "A" };
const B = { time: "2025-03-04 08:00:00", fare: 290, reference: "B" };
const C = { time: "2025-03-05 08:00:00", fare: 290, reference: "C" };

describe("combineTrips", () => {
  test("overlapping exports are combined, in any order", async () => {
    const newer = await readCsv([C, B]);
    const older = await readCsv([B, A]);
    const expected = [A, B, C].map(trip);
    expect(combineTrips([newer, older])).toEqual(expected);
    expect(combineTrips([older, newer])).toEqual(expected);
    expect(combineTrips([older, newer, older])).toEqual(expected);
  });

  test("the same trip is recognized in both time formats", async () => {
    const newer = await readCsv([C, B]);
    const older = await readCsv([
      { ...B, time: "2025-03-04T13:00:00+00:00" },
      { ...A, time: "2025-03-03T13:00:00+00:00" },
    ]);
    expect(combineTrips([newer, older])).toEqual([A, B, C].map(trip));
  });

  test("if exports disagree on a trip, the one with the latest trips wins", async () => {
    const newer = await readCsv([C, { ...B, productType: "Stored Value" }]);
    const older = await readCsv([{ ...B, productType: "Free Transfer" }, A]);
    for (const exports of [
      [newer, older],
      [older, newer],
    ]) {
      expect(combineTrips(exports)[1]?.productType).toBe("Stored Value");
    }
  });

  test("two cards can be used at the same time", async () => {
    const other = { ...A, card: "CARD-B", reference: "A2" };
    expect(combineTrips([await readCsv([A, other])])).toHaveLength(2);
  });

  test("different trips with the same reference are an error", async () => {
    const exports = [
      await readCsv([A]),
      await readCsv([{ ...B, reference: "A" }]),
    ];
    expect(() => combineTrips(exports)).toThrow(ReferenceConflictError);
  });
});

describe("coveredPeriods", () => {
  test("weeks without rides at the edge of an export aren't gaps", async () => {
    const exports = [
      await readOne(
        omnyZip({
          from: "2025-02-01",
          to: "2025-01-01",
          rows: [{ ...A, time: "2025-01-10 08:00:00" }],
        }),
      ),
      await readOne(
        omnyZip({ from: "2025-03-10", to: "2025-02-01", rows: [B] }),
      ),
    ];
    expect(coveredPeriods(exports)).toEqual([
      { start: "2025-01-10 08:00:00", end: B.time },
    ] as never);
  });

  test("days that no export covers are gaps", async () => {
    const exports = [
      await readOne(
        omnyZip({ from: "2025-03-10", to: "2025-02-15", rows: [B] }),
      ),
      await readOne(
        omnyZip({
          from: "2025-02-01",
          to: "2025-01-01",
          rows: [{ ...A, time: "2025-01-10 08:00:00" }],
        }),
      ),
    ];
    expect(coveredPeriods(exports)).toEqual([
      { start: "2025-01-10 08:00:00", end: "2025-02-01 00:00:00" },
      { start: "2025-02-15 00:00:00", end: B.time },
    ] as never);
  });

  test(".csvs only cover their own trips", async () => {
    const exports = [await readCsv([A]), await readCsv([C])];
    expect(coveredPeriods(exports)).toEqual([
      { start: A.time, end: A.time },
      { start: C.time, end: C.time },
    ] as never);
  });

  test("an export covers its own trips, even if its zip has the wrong time", async () => {
    const contents = omnyZip({
      from: "2025-03-10",
      to: "2025-03-01",
      made: "1980-01-01T00:00:00Z",
      rows: [C, A],
    });
    expect(coveredPeriods([await readOne(contents)])).toEqual([
      { start: A.time, end: C.time },
    ] as never);
  });

  test("exports without trips don't cover anything", async () => {
    const empty = omnyZip({ from: "2020-01-01", to: "2019-06-01", rows: [] });
    expect(coveredPeriods([await readOne(empty)])).toEqual([]);
  });
});
