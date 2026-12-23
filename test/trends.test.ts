import { expect, test } from "bun:test";

import { summarize } from "../src/core/summary.ts";
import type { LocalDate } from "../src/core/time.ts";
import { trends } from "../src/core/trends.ts";
import { omnyZip, readCsv, readOne } from "./exports.ts";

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
