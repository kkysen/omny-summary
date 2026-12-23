import { expect, test } from "bun:test";

import { simulateFareCap } from "../src/core/fare-cap.ts";
import {
  futureCardSavings,
  NoTripsError,
  summarize,
} from "../src/core/summary.ts";
import type { LocalDate } from "../src/core/time.ts";
import { readCsv } from "./exports.ts";

test("transfers and the AirTrain aren't rides, but UNKNOWN trips are", async () => {
  const day = "2025-03-03";
  const summary = summarize([
    await readCsv([
      { time: `${day} 08:00:00`, fare: 290 },
      {
        time: `${day} 08:20:00`,
        fare: 0,
        mode: "Bus",
        productType: "Free Transfer",
      },
      {
        time: `${day} 09:00:00`,
        fare: 0,
        mode: "Bus",
        productType: "Stored Value",
      },
      { time: `${day} 10:00:00`, fare: 850, mode: "Light Rail" },
      { time: `${day} 11:00:00`, fare: 290, mode: "UNKNOWN" },
    ]),
  ]);
  expect(summary).toMatchObject({
    totalFare: 1430,
    rideFare: 580,
    fareCapSaved: 0,
    nyctTrips: 4,
    productTypes: [
      { value: "PAYGO", count: 3 },
      { value: "Free Transfer", count: 2 },
    ],
  });
  expect(summary.rides.map((ride) => ride.mode)).toEqual(["Subway", "UNKNOWN"]);
  expect(futureCardSavings(summary)).toBe(72);
});

test("exports without any trips are an error", async () => {
  const empty = await readCsv([]);
  expect(() => summarize([])).toThrow(NoTripsError);
  expect(() => summarize([empty])).toThrow(NoTripsError);
});

test("a range keeps what came before it for the caps", async () => {
  // A week that hits the $34 cap on its last day.
  const fares = [...Array.from({ length: 11 }, () => 290), 210, 0];
  const exports = [
    await readCsv(
      fares.map((fare, i) => ({
        time: `2025-03-0${3 + Math.floor(i / 2)} ${10 + (i % 2)}:00:00`,
        fare,
      })),
    ),
  ];
  const range = {
    from: "2025-03-08" as LocalDate,
    to: "2025-03-08" as LocalDate,
  };
  const summary = summarize(exports, range);
  expect(summary).toMatchObject({
    totalFare: 500,
    fareCapSaved: 80,
    weeksCapped: 1,
    days: 1,
    periods: [{ start: "2025-03-08 00:00:00", end: "2025-03-08 23:59:59" }],
    weeklyCapCheck: {
      charged: 500,
      expected: 500,
      expectedWithoutFreeRides: 500,
      rides: 2,
      uncheckedRides: 0,
      differences: [],
    },
  });
  expect(summary.trips).toHaveLength(2);
  expect(
    simulateFareCap(
      summary.allRides,
      { days: 7, cap: 3400, fare: null },
      range,
    ),
  ).toMatchObject({ uncappedFare: 580, cappedFare: 500, capsHit: 1 });

  // Every day on its own adds up to the whole week.
  const days = [3, 4, 5, 6, 7, 8, 9].map((day) => {
    const date = `2025-03-0${day}` as LocalDate;
    return summarize(exports, { from: date, to: date });
  });
  const total = days.reduce((sum, day) => sum + day.totalFare, 0);
  expect(total).toBe(summarize(exports).totalFare);
});
