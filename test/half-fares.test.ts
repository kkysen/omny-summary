import { expect, test } from "bun:test";

import { COMPARED_CAPS, simulateFareCap } from "../src/core/fare-cap.ts";
import { markHalfFares } from "../src/core/fares.ts";
import { summarize, type Summary } from "../src/core/summary.ts";
import { capWeeks } from "../src/core/weekly-cap.ts";
import { type OmnyZip, omnyZip, readOne, rides } from "./exports.ts";

type Row = readonly [string, number];

/** 11 full rides, then what's left of the cap, then a free one. */
function cappedWeek(day: string, fare: number, rest: number): Row[] {
  return [
    ...Array.from({ length: 11 }, (_, i): Row => [
      `${day} ${String(6 + i).padStart(2, "0")}:00`,
      fare,
    ]),
    [`${day} 20:00`, rest],
    [`${day} 21:00`, 0],
  ];
}

async function summaryOf(rows: readonly Row[], to: string): Promise<Summary> {
  const file: OmnyZip = {
    from: to,
    to: "2025-01-01",
    rows: rows
      .map(([time, fare]) => ({ time: `${time}:00`, fare }))
      .toReversed(),
  };
  return summarize([await readOne(omnyZip(file))]);
}

test.each([
  ["2025-03-03", 145, 105, 1700],
  ["2026-03-02", 150, 100, 1750],
])("a capped week on %s", async (day, fare, rest, cap) => {
  const summary = await summaryOf(cappedWeek(day, fare, rest), day);
  expect(summary).toMatchObject({
    rideFare: cap,
    weeksCapped: 1,
    fareCapSaved: fare * 13 - cap,
    halfFareRides: 13,
    // The full fares would have reached the cap too.
    halfFareSaved: cap,
  });
  expect(summary.weeklyCapCheck.differences).toEqual([]);
  expect(summary.weeklyCapCheck.expected).toBe(cap);
  expect(summary.currentWeeks).toMatchObject([
    { cap, spent: cap, ridesUntilFree: 0 },
  ]);
});

test("full fares have nothing saved by half fares", async () => {
  const summary = await summaryOf(
    cappedWeek("2026-03-02", 300, 200),
    "2026-03-02",
  );
  expect(summary).toMatchObject({ halfFareRides: 0, halfFareSaved: 0 });
});

test("a card that changes to half fares starts a new week", async () => {
  const summary = await summaryOf(
    [
      ["2026-03-02 08:00", 300],
      ["2026-03-03 08:00", 300],
      ["2026-03-04 08:00", 150],
    ],
    "2026-03-05",
  );
  expect(summary.weeklyCapCheck.differences).toEqual([]);
  expect(summary).toMatchObject({
    weeksCapped: 0,
    fareCapSaved: 0,
    halfFareRides: 1,
    halfFareSaved: 150,
  });
  expect(summary.currentWeeks).toMatchObject([
    { start: "2026-03-04", spent: 150, cap: 1750, ridesUntilFree: 11 },
  ]);
  expect(capWeeks(summary.allRides, summary.allPeriods)).toHaveLength(2);
});

test("other caps are half as much for half fares", () => {
  const full = rides(...cappedWeek("2026-03-02", 300, 200));
  const half = markHalfFares(rides(...cappedWeek("2026-03-02", 150, 100)));
  const pass = { days: 30, cap: 13200, fare: 290, isPass: true };
  for (const cap of [...COMPARED_CAPS, pass]) {
    const expected = simulateFareCap(full, cap);
    expect(simulateFareCap(half, cap)).toMatchObject({
      uncappedFare: expected.uncappedFare / 2,
      cappedFare: expected.cappedFare / 2,
      capsHit: expected.capsHit,
      breakEvenRides: expected.breakEvenRides,
    });
  }
  // This one is already for half fares.
  const halfCap = { days: 7, cap: 1750, fare: 150 };
  expect(simulateFareCap(half, halfCap).cappedFare).toBe(1750);
  expect(simulateFareCap(full, halfCap).cappedFare).toBe(1750);
});
