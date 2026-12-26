import { describe, expect, test } from "bun:test";

import { sum } from "../src/core/money.ts";
import { summarize } from "../src/core/summary.ts";
import { dateOf, type LocalDate } from "../src/core/time.ts";
import { type TrendPoint, trends } from "../src/core/trends.ts";
import { cappedWeeks } from "../src/core/weekly-cap.ts";
import { exampleFiles } from "../src/web/example.ts";
import { bytes, omnyZip, readCsv, readOne, type TripRow } from "./exports.ts";

test("each month and year, with ones missing data in between", async () => {
  const summary = summarize([
    await readCsv([
      { time: "2024-11-30 08:00:00", fare: 290 },
      { time: "2024-11-30 08:20:00", fare: 0, productType: "Free Transfer" },
    ]),
    await readOne(
      omnyZip({
        from: "2025-03-01",
        to: "2025-01-31",
        rows: [
          { time: "2025-03-01 00:00:00", fare: 290, mode: "Bus" },
          { time: "2025-01-31 08:00:00", fare: 850, mode: "Light Rail" },
        ],
      }),
    ),
  ]);

  const months = trends(summary, "month");
  expect(
    months.map(({ name, days, isPartial }) => [name, days, isPartial]),
  ).toEqual([
    ["2024-11", 1, true],
    ["2024-12", 0, true],
    ["2025-01", 1, true],
    ["2025-02", 28, false],
    ["2025-03", 1, true],
  ]);
  expect(months[0]).toMatchObject({
    trips: 2,
    rides: 1,
    subwayRides: 1,
    transfers: 1,
    totalFare: 290,
  });
  expect(months[2]).toMatchObject({ rides: 0, totalFare: 850, rideFare: 0 });
  expect(months[4]).toMatchObject({ rides: 1, busRides: 1, subwayRides: 0 });

  const years = trends(summary, "year");
  expect(years.map(({ name, days, trips }) => [name, days, trips])).toEqual([
    ["2024", 1, 2],
    ["2025", 30, 2],
  ]);
});

test("a capped week counts in the month that reached the cap", async () => {
  // From April 28, reaching $34 on May 1, with a free ride on May 2.
  const fares = [...Array.from({ length: 11 }, () => 290), 210, 0];
  const dates = ["04-28", "04-29", "04-30", "05-01", "05-02"];
  const exports = [
    await readCsv(
      fares.map((fare, i) => ({
        time: `2025-${dates[Math.floor(i / 3)]} ${10 + (i % 3)}:00:00`,
        fare,
      })),
    ),
  ];
  const summary = summarize(exports);
  const months = trends(summary, "month");
  expect(months).toMatchObject([
    { name: "2025-04", weeksCapped: 0, fareCapSaved: 0, totalFare: 290 * 9 },
    { name: "2025-05", weeksCapped: 1, fareCapSaved: 80 + 290, totalFare: 790 },
  ]);
  const total = months.reduce((sum, month) => sum + month.totalFare, 0);
  expect(total).toBe(summary.totalFare);

  const may = { from: "2025-05-01" as LocalDate, to: null };
  expect(trends(summarize(exports, may), "month")).toMatchObject([
    { name: "2025-05", weeksCapped: 1, fareCapSaved: 370 },
  ]);
});

test("each day, with ones missing data in between", async () => {
  const summary = summarize([
    await readCsv([
      { time: "2025-02-27 08:00:00", fare: 290 },
      { time: "2025-03-01 00:30:00", fare: 290 },
      { time: "2025-03-01 23:30:00", fare: 290 },
    ]),
    await readCsv([{ time: "2025-03-03 08:00:00", fare: 290 }]),
  ]);
  expect(
    trends(summary, "day").map(({ name, rides, days }) => [name, rides, days]),
  ).toEqual([
    ["2025-02-27", 1, 1],
    ["2025-02-28", 0, 1],
    ["2025-03-01", 2, 1],
    ["2025-03-02", 0, 0],
    ["2025-03-03", 1, 1],
  ]);
});

test("days can start at another hour", async () => {
  const summary = summarize([
    await readCsv([
      { time: "2025-03-01 03:59:59", fare: 290 },
      { time: "2025-03-01 04:00:00", fare: 290 },
      { time: "2025-03-02 01:00:00", fare: 290 },
      { time: "2025-03-03 08:00:00", fare: 290 },
    ]),
    // Nothing is known about the night before.
    await readCsv([{ time: "2025-03-06 08:00:00", fare: 290 }]),
  ]);
  expect(
    trends(summary, "day", 0, 4).map(({ name, rides, days, isPartial }) => [
      name,
      rides,
      days,
      isPartial,
    ]),
  ).toEqual([
    ["2025-02-28", 1, 1, true],
    ["2025-03-01", 2, 1, false],
    ["2025-03-02", 0, 1, false],
    ["2025-03-03", 1, 1, true],
    ["2025-03-04", 0, 0, true],
    ["2025-03-05", 0, 0, true],
    ["2025-03-06", 1, 1, true],
  ]);
  // Only days do.
  expect(trends(summary, "month", 0, 4)).toEqual(trends(summary, "month"));
});

test("the cap is reached on the day that the ride is in", async () => {
  const fares = [...Array.from({ length: 11 }, () => 290), 210];
  const summary = summarize([
    await readCsv(
      fares.map((fare, i) => ({
        time: i === 11 ? "2025-05-02 01:00:00" : `2025-05-01 ${10 + i}:00:00`,
        fare,
      })),
    ),
  ]);
  const capped = (dayStart: number) =>
    trends(summary, "day", 0, dayStart).map(({ weeksCapped }) => weeksCapped);
  expect(capped(0)).toEqual([0, 1]);
  expect(capped(4)).toEqual([1, 0]);
});

test("weeks can start on any day", async () => {
  const summary = summarize([
    await readCsv([
      // A Sunday, a Monday, and the Tuesday 2 weeks later.
      { time: "2025-03-02 08:00:00", fare: 290 },
      { time: "2025-03-03 08:00:00", fare: 290 },
    ]),
    await readCsv([{ time: "2025-03-18 08:00:00", fare: 290 }]),
  ]);
  const weeks = (start: number) =>
    trends(summary, "week", start).map(({ name, rides, days }) => [
      name,
      rides,
      days,
    ]);
  expect(weeks(0)).toEqual([
    ["2025-02-24", 1, 1],
    ["2025-03-03", 1, 1],
    ["2025-03-10", 0, 0],
    ["2025-03-17", 1, 1],
  ]);
  expect(weeks(6)).toEqual([
    ["2025-03-02", 2, 2],
    ["2025-03-09", 0, 0],
    ["2025-03-16", 1, 1],
  ]);
});

describe("the weeks that OMNY counted", () => {
  const weeks = async (rows: readonly TripRow[]) =>
    trends(summarize([await readCsv(rows)]), "week", "cap").map(
      ({ name, rides, days, isPartial }) => [name, rides, days, isPartial],
    );
  const on = (dates: readonly string[], card = "CARD-A") =>
    dates.map((date) => ({ time: `${date} 08:00:00`, fare: 290, card }));

  test("start on the first ride after the last one, even without reaching the cap", async () => {
    expect(
      await weeks(on(["2025-03-01", "2025-03-09", "2025-03-12", "2025-03-17"])),
    ).toEqual([
      // The 8th has no trips, so it isn't shown.
      ["2025-03-01", 1, 7, false],
      ["2025-03-09", 2, 7, false],
      // The 16th isn't either.
      ["2025-03-17", 1, 1, true],
    ]);
  });

  test("are filled in with empty ones when there are no rides", async () => {
    expect(await weeks(on(["2025-03-01", "2025-03-20"]))).toEqual([
      ["2025-03-01", 1, 7, false],
      ["2025-03-08", 0, 7, false],
      ["2025-03-20", 1, 1, true],
    ]);
  });

  test("are from the card with the most taps when they overlap", async () => {
    const main = ["2025-03-03", "2025-03-04", "2025-03-05", "2025-03-06"];
    const later = ["2025-03-12", "2025-03-13", "2025-03-14", "2025-03-15"];
    expect(
      await weeks([
        // The other card's first week starts sooner, but has fewer taps.
        ...on(["2025-03-01", "2025-03-04"], "CARD-B"),
        ...on(main),
        // It has more of them later on.
        ...on(["2025-03-11"]),
        ...on(later, "CARD-B"),
      ]),
    ).toEqual([
      ["2025-03-01", 1, 2, false],
      ["2025-03-03", 5, 7, false],
      ["2025-03-10", 1, 2, false],
      ["2025-03-12", 4, 4, true],
    ]);
  });

  test("were from Monday to Sunday before August 2023", async () => {
    const rows = on(["2023-03-01", "2023-03-08", "2023-03-13"]).map((row) => ({
      ...row,
      fare: 275,
    }));
    expect(await weeks(rows)).toEqual([
      ["2023-02-27", 1, 5, true],
      ["2023-03-06", 1, 7, false],
      ["2023-03-13", 1, 1, true],
    ]);
  });

  test("count every ride once, whatever OMNY left out", async () => {
    const files = await Promise.all(
      exampleFiles().map(({ text }) => readOne(bytes(text))),
    );
    const summary = summarize(files);
    const points = trends(summary, "week", "cap");
    const total = (count: (point: TrendPoint) => number) =>
      sum(points.map(count));
    expect(total(({ rides }) => rides)).toBe(summary.rides.length);
    expect(total(({ trips }) => trips)).toBe(summary.trips.length);
    expect(total(({ totalFare }) => totalFare)).toBe(summary.totalFare);
    expect(total(({ weeksCapped }) => weeksCapped)).toBe(summary.weeksCapped);
    expect(points.map(({ name }) => name)).toEqual(
      points.map(({ name }) => name).sort(),
    );
    // Every capped week is one of them.
    const names = new Set(points.map(({ name }) => name));
    for (const week of cappedWeeks(summary.allRides, summary.allPeriods)) {
      expect(names).toContain(dateOf(week.first));
    }
  });
});
