import { expect, test } from "bun:test";

import type { Export, Trip } from "../src/core/export.ts";
import type { LocalDate, LocalTime } from "../src/core/time.ts";
import {
  defaultYear,
  type StyleName,
  wrap,
  yearsWithTrips,
} from "../src/core/wrapped.ts";
import {
  missingText,
  shareFacts,
  styleText,
  styleWithArticle,
  wrappedFacts,
} from "../src/display/wrapped-text.ts";
import { rides, trip } from "./exports.ts";

const NOW = "2026-06-10 15:00:00" as LocalTime;

function exportOf(trips: readonly Trip[], from?: string, to?: string): Export {
  return {
    source: "test",
    trips,
    requested:
      from === undefined || to === undefined
        ? null
        : {
            start: `${from} 00:00:00` as LocalTime,
            end: `${to} 23:59:59` as LocalTime,
          },
  };
}

test("streaks and the busiest times", () => {
  const trips = rides(
    ["2025-03-03 08:00", 290],
    ["2025-03-04 08:30", 290],
    ["2025-03-04 23:00", 290],
    ["2025-03-05 08:00", 290],
    ["2025-03-20 08:00", 290],
    ["2025-03-21 01:30", 290],
  );
  const wrapped = wrap(
    [exportOf(trips, "2025-01-01", "2025-12-31")],
    2025,
    NOW,
  );
  expect(wrapped).toMatchObject({
    // Since the first trip.
    days: 304,
    isSoFar: false,
    missing: [],
    busiestDay: { date: "2025-03-04", rides: 2 },
    busiestWeek: { from: "2025-03-03", to: "2025-03-09", rides: 4 },
    busiestMonth: { month: 2, rides: 6 },
    ridingStreak: { from: "2025-03-03", to: "2025-03-05", days: 3 },
    restStreak: { from: "2025-03-22", to: "2025-12-31", days: 285 },
    topHour: { hour: 8, rides: 4 },
    lateNightRides: 1,
    // 1:30 AM is the end of a night, not the start of a day.
    earliest: "2025-03-03 08:00:00",
    latest: "2025-03-21 01:30:00",
    cheapestWeek: { monday: "2025-03-17", rides: 2 },
    lastYear: null,
  });
  expect(wrapped.calendar).toHaveLength(365);
  expect(wrapped.calendar[0]?.rides).toBeNull();
});

test("the busiest week starts on any day, and a day at any hour", () => {
  const trips = rides(
    // A Sunday, then from Thursday to the next Wednesday.
    ["2025-03-02 08:00", 290],
    ["2025-03-06 08:00", 290],
    ["2025-03-08 22:00", 290],
    ["2025-03-09 03:59", 290],
    ["2025-03-09 04:00", 290],
    ["2025-03-12 08:00", 290],
    // The last night of the year ends in the next one.
    ["2026-01-01 01:00", 290],
  );
  const exports = [exportOf(trips, "2025-01-01", "2026-06-01")];
  expect(wrap(exports, 2025, NOW)).toMatchObject({
    busiestDay: { date: "2025-03-09", rides: 2 },
    busiestWeek: { from: "2025-03-06", to: "2025-03-12", days: 7, rides: 5 },
  });
  const from4 = wrap(exports, 2025, NOW, 4);
  expect(from4).toMatchObject({
    busiestDay: { date: "2025-03-08", rides: 2 },
    busiestWeek: { from: "2025-03-06", to: "2025-03-12", rides: 5 },
    // Only the busiest ones are different.
    latest: wrap(exports, 2025, NOW).latest,
  });
  const facts = wrappedFacts(from4)[0]?.facts ?? [];
  expect(facts.find(({ name }) => name === "Busiest day")?.detail).toBe(
    "2 rides, where a day starts at 4 AM",
  );
  const lastNight = [
    exportOf(
      rides(
        ["2026-01-01 01:00", 290],
        ["2025-12-30 08:00", 290],
        ["2025-12-31 08:00", 290],
      ).toSorted((a, b) => (a.time < b.time ? -1 : 1)),
      "2025-01-01",
      "2026-06-01",
    ),
  ];
  expect(wrap(lastNight, 2025, NOW, 4)).toMatchObject({
    busiestDay: { date: "2025-12-31", rides: 2 },
    busiestWeek: { from: "2025-12-30", to: "2025-12-31", days: 2, rides: 3 },
  });
});

test("missing dates are listed, and aren't breaks from riding", () => {
  const exports = [
    exportOf(rides(["2025-03-01 08:00", 290]), "2025-03-01", "2025-03-05"),
    exportOf(rides(["2025-11-30 08:00", 290]), "2025-11-28", "2025-12-31"),
  ];
  const wrapped = wrap(exports, 2025, NOW);
  expect(wrapped.missing.map(({ from, to }) => [from, to])).toEqual([
    ["2025-01-01", "2025-02-28"],
    ["2025-03-06", "2025-11-27"],
  ] as [LocalDate, LocalDate][]);
  expect(wrapped.days).toBe(5 + 34);
  expect(wrapped.restStreak?.days).toBe(31);
  expect(missingText(wrapped)).toBe(
    "Your exports are missing 326 days of 2025, so the real numbers are higher: Jan 1 to Feb 28; Mar 6 to Nov 27.",
  );
});

test("a year so far ends with the data, and is compared to the same dates", () => {
  const trips = rides(
    ["2024-12-01 08:00", 290],
    ["2025-02-01 08:00", 290],
    // After the newest date this year.
    ["2025-08-01 08:00", 290],
    ["2026-02-01 08:00", 300],
    ["2026-02-02 08:00", 300],
  );
  const wrapped = wrap(
    [exportOf(trips, "2024-01-01", "2026-05-31")],
    2026,
    NOW,
  );
  expect(wrapped).toMatchObject({
    isSoFar: true,
    to: "2026-05-31",
    days: 151,
    missing: [],
    lastYear: { days: 151, rides: 2, lastRides: 1, fare: 600, lastFare: 290 },
  });
  const compared = wrappedFacts(wrapped).at(-1);
  expect(compared?.title).toBe("Compared to 2025");
  expect(compared?.facts[0]?.value).toBe("100.0% more");
});

test("February 29 isn't compared to a year without one", () => {
  const trips = rides(["2023-01-01 08:00", 275], ["2024-02-29 08:00", 290]);
  const wrapped = wrap(
    [exportOf(trips, "2023-01-01", "2024-12-31")],
    2024,
    NOW,
  );
  expect(wrapped.days).toBe(366);
  expect(wrapped.lastYear).toMatchObject({ days: 365, rides: 0, lastRides: 1 });
});

test("capped weeks", () => {
  // The cap is $34: 11 full fares, then $2.10, then free.
  const fares = [...new Array<number>(11).fill(290), 210, 0, 0];
  const week = (first: number, perDay: number) =>
    fares.map((fare, i) => {
      const day = String(first + Math.floor(i / perDay)).padStart(2, "0");
      const hour = String(8 + (i % perDay)).padStart(2, "0");
      return [`2025-03-${day} ${hour}:00`, fare] as const;
    });
  const trips = rides(...week(3, 3), ...week(17, 7));
  const wrapped = wrap(
    [exportOf(trips, "2025-01-01", "2025-12-31")],
    2025,
    NOW,
  );
  expect(wrapped).toMatchObject({
    freeRides: 4,
    bestCap: { saved: 80 + 2 * 290, rides: 14, freeRides: 2 },
    fastestCap: {
      first: "2025-03-17 08:00:00",
      reached: "2025-03-18 12:00:00",
    },
    // The 4th day and the 2nd.
    usualCapDay: 2,
  });
  const free = wrappedFacts(wrapped).find(
    ({ title }) => title === "Free rides",
  );
  expect(free?.facts.find(({ name }) => name === "Fastest cap")?.value).toBe(
    "1 day 4 hours",
  );
});

test.each<[StyleName, string, string, string]>([
  // The 3rd is a Monday, and the 8th is a Saturday.
  ["Night Owl", "2025-03-03 23:00", "Subway", "a Night Owl"],
  ["Early Bird", "2025-03-03 05:30", "Subway", "an Early Bird"],
  ["Commuter", "2025-03-03 08:30", "Subway", "a Commuter"],
  ["Weekend Rider", "2025-03-08 13:00", "Subway", "a Weekend Rider"],
  ["Bus Fan", "2025-03-03 13:00", "Bus", "a Bus Fan"],
  ["All-Rounder", "2025-03-03 13:00", "Subway", "an All-Rounder"],
])("%s", (style, time, mode, withArticle) => {
  const ride = trip({ time: `${time}:00`, fare: 290, mode });
  const wrapped = wrap([exportOf([ride])], 2025, NOW);
  expect(wrapped.style).toBe(style);
  expect(styleWithArticle(wrapped)).toBe(withArticle);
  expect(styleText(wrapped)).toEndWith(".");
});

test("a year with only trips that aren't rides", () => {
  const train = trip({
    time: "2025-03-03 08:00:00",
    fare: 850,
    mode: "Light Rail",
  });
  const wrapped = wrap([exportOf([train])], 2025, NOW);
  expect(wrapped).toMatchObject({
    busiestDay: null,
    busiestMonth: null,
    ridingStreak: null,
    topHour: null,
    latest: null,
    style: "All-Rounder",
  });
  expect(wrappedFacts(wrapped).length).toBeGreaterThan(0);
});

test("the default is this year, or the newest with trips", () => {
  const old = exportOf(
    rides(["2023-03-03 08:00", 275], ["2024-03-03 08:00", 290]),
  );
  const current = exportOf(rides(["2026-03-03 08:00", 300]));
  expect(yearsWithTrips([old, current])).toEqual([2026, 2024, 2023]);
  expect(defaultYear([old, current], NOW)).toBe(2026);
  expect(defaultYear([old], NOW)).toBe(2024);
});

test("money and exact times are only shared if they're chosen", () => {
  const trips = rides(["2025-03-03 08:00", 290], ["2025-03-04 08:30", 290]);
  const wrapped = wrap([exportOf(trips)], 2025, NOW);
  const text = (money: boolean, times: boolean) =>
    shareFacts(wrapped, { money, times })
      .map(({ value }) => value)
      .join(", ");
  expect(text(false, false)).not.toMatch(/\$|:|Mar \d/);
  expect(text(true, false)).toContain("$6");
  expect(text(false, true)).toMatch(/Mar 3, 8:30 AM/);
});
