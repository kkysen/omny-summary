import { expect, test } from "bun:test";

import {
  futureCardSavings,
  NoTripsError,
  summarize,
} from "../src/core/summary.ts";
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
