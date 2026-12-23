import { describe, expect, test } from "bun:test";

import type { Trip } from "../src/core/export.ts";
import type { Cents } from "../src/core/money.ts";
import type { LocalDate, LocalTime } from "../src/core/time.ts";
import {
  cappedWeeks,
  capReachedDates,
  type CapWeek,
  capWeeks,
  checkWeeklyCaps,
} from "../src/core/weekly-cap.ts";
import { rides, trip } from "./exports.ts";

function check(
  trips: readonly Trip[],
  start = trips.at(0),
  end = trips.at(-1),
) {
  if (!start || !end) {
    throw new Error("a test has no rides");
  }
  return checkWeeklyCaps(trips, [{ start: start.time, end: end.time }]);
}

/** `count` rides for the full fare, hourly from 6 AM. */
function fullFares(date: string, count: number, fare: Cents) {
  return Array.from(
    { length: count },
    (_, i) => [`${date} ${String(6 + i).padStart(2, "0")}:00`, fare] as const,
  );
}

/** 11 rides at $2.90 and one at $2.10 is $34. */
const CAPPED_WEEK = [
  ...fullFares("2025-03-03", 11, 290),
  ["2025-03-04 08:00", 210],
  ["2025-03-09 08:00", 0],
] as const;

/**
 * A ride more than a week before the others.
 * Without it, their week might have started before the data, so it wouldn't be checked.
 */
function rideBefore(date: string) {
  return [`${date} 08:00`, 290] as const;
}

describe("weeks that match the cap", () => {
  test.each([
    ["before there was a cap", rides(...fullFares("2021-03-01", 14, 275)), 0],
    [
      "the $33 cap, which is exactly 12 rides",
      rides(...fullFares("2023-03-06", 12, 275), ["2023-03-07 08:00", 0]),
      1,
    ],
    ["the $34 cap", rides(...CAPPED_WEEK), 1],
    [
      "the $35 cap",
      rides(
        ...fullFares("2026-03-02", 11, 300),
        ["2026-03-03 08:00", 200],
        ["2026-03-04 08:00", 0],
      ),
      1,
    ],
    [
      "a new week after 7 days",
      rides(...CAPPED_WEEK, ["2025-03-10 08:00", 290]),
      1,
    ],
    [
      "a week that isn't capped",
      rides(["2025-03-03 08:00", 290], ["2025-03-04 08:00", 290]),
      0,
    ],
  ])("%s", (_, trips, weeksCapped) => {
    const result = check(trips);
    expect(result.differences).toEqual([]);
    expect(result.expected).toBe(result.charged);
    expect(result.rides).toBe(trips.length);
    expect(capReachedDates(trips)).toHaveLength(weeksCapped);
  });

  test("a Monday starts a new week under the old rules", () => {
    // From Saturday to Monday, so 12 rides, then a full fare.
    const trips = rides(
      ...fullFares("2023-03-11", 12, 275),
      ["2023-03-12 08:00", 0],
      ["2023-03-13 08:00", 275],
    );
    expect(check(trips).differences).toEqual([]);
  });

  test("each card has its own cap", () => {
    const one = rides(...fullFares("2025-03-03", 8, 290));
    const two = one.map((ride) => ({ ...ride, card: "CARD-B" }));
    expect(check([...one, ...two]).differences).toEqual([]);
  });

  test("back-to-back capped weeks are counted separately", () => {
    const nextWeek = [
      ...fullFares("2025-03-10", 11, 290),
      ["2025-03-11 08:00", 210],
    ] as const;
    expect(capReachedDates(rides(...CAPPED_WEEK, ...nextWeek))).toHaveLength(2);
  });
});

describe("weeks that don't match the cap", () => {
  test("a ride left out of the capped week that started after it", () => {
    const uncounted = ["2025-03-01 08:00", 290] as const;
    const trips = rides(rideBefore("2025-02-20"), uncounted, ...CAPPED_WEEK);
    expect(check(trips).differences).toEqual([
      {
        kind: "uncounted",
        rides: rides(uncounted),
        weekStart: "2025-03-03",
      },
    ] as never);
  });

  test("a full fare in a week that was already capped", () => {
    const trips = rides(rideBefore("2025-02-20"), ...CAPPED_WEEK, [
      "2025-03-09 09:00",
      290,
    ]);
    const result = check(trips);
    expect(result.charged - result.expected).toBe(290);
    expect(result.differences).toEqual([
      {
        kind: "different fare",
        ride: rides(["2025-03-09 09:00", 290])[0],
        expected: 0,
        weekStart: "2025-03-03",
      },
    ] as never);
  });

  test("the cap going up in the middle of a week", () => {
    const trips = rides(
      rideBefore("2025-12-20"),
      ...fullFares("2026-01-01", 11, 290),
      ["2026-01-02 08:00", 210],
      ["2026-01-04 08:00", 0],
      ["2026-01-04 09:00", 100],
    );
    const { differences, charged, expected } = check(trips);
    expect(charged).toBe(expected);
    expect(
      differences.map(
        (d) => d.kind === "different fare" && [d.ride.fare, d.expected],
      ),
    ).toEqual([
      [0, 100],
      [100, 0],
    ]);
    expect(capReachedDates(trips)).toHaveLength(1);
  });

  test("free rides that shouldn't have been may not have been taken otherwise", () => {
    // Capped a ride early.
    const trips = rides(
      rideBefore("2025-02-20"),
      ...fullFares("2025-03-03", 10, 290),
      ["2025-03-04 08:00", 210],
      ["2025-03-04 09:00", 0],
    );
    const result = check(trips);
    expect(result.charged).toBe(290 * 11 + 210);
    // The last two would have been $2.90 and $2.10.
    expect(result.expected).toBe(290 * 12 + 210);
    // Or $2.90, without the last.
    expect(result.expectedWithoutFreeRides).toBe(290 * 12);
  });
});

test("a week that may have started before the data isn't checked", () => {
  const trips = rides(
    ["2025-03-01 08:00", 210],
    ["2025-03-01 09:00", 0],
    ...CAPPED_WEEK,
  );
  const result = check(trips);
  expect(result.uncheckedRides).toBe(2);
  expect(result.rides).toBe(CAPPED_WEEK.length);
  expect(result.differences).toEqual([]);
});

test("each period between gaps is checked on its own", () => {
  const partial = trip({ time: "2025-06-01 08:00:00", fare: 0 });
  const [first] = rides(["2025-03-03 08:00", 290]);
  if (!first) {
    throw new Error("a test has no rides");
  }
  const { uncheckedRides, differences } = checkWeeklyCaps(
    [first, partial],
    [first, partial].map(({ time }) => ({ start: time, end: time })),
  );
  expect(uncheckedRides).toBe(1);
  expect(differences).toEqual([]);
});

test("every week of the cap, whether or not it was reached", () => {
  const trips = rides(
    rideBefore("2025-02-20"),
    // OMNY left this one out of the week that starts after it.
    ["2025-03-02 08:00", 290],
    ...CAPPED_WEEK,
    ["2025-03-20 08:00", 290],
  );
  const period = {
    start: "2025-02-20 00:00:00" as LocalTime,
    end: "2025-03-20 08:00:00" as LocalTime,
  };
  const week = (
    first: string,
    end: string,
    others: Partial<CapWeek>,
  ): Partial<CapWeek> => ({
    first: `${first}:00` as LocalTime,
    end: end as LocalDate,
    reached: null,
    countedFrom: null,
    isPartial: false,
    rides: 1,
    paid: 290,
    saved: 0,
    ...others,
  });
  const before = week("2025-02-20 08:00", "2025-02-26", {});
  const uncounted = week("2025-03-02 08:00", "2025-03-08", {
    countedFrom: "2025-03-03" as LocalDate,
  });
  const capped = week("2025-03-03 06:00", "2025-03-09", {
    reached: "2025-03-04 08:00:00" as LocalTime,
    rides: 13,
    freeRides: 1,
    paid: 3400,
    saved: 80 + 290,
  });
  const last = week("2025-03-20 08:00", "2025-03-26", { isPartial: true });
  expect(capWeeks(trips, [period])).toMatchObject([
    before,
    uncounted,
    capped,
    last,
  ]);
  // The data can go on after the last ride.
  const asOf = "2025-04-01 00:00:00" as LocalTime;
  expect(capWeeks(trips, [period], { asOf }).at(-1)?.isPartial).toBe(false);
  // A week that's partly in the range is still whole.
  const day = "2025-03-09" as LocalDate;
  expect(
    capWeeks(trips, [period], { range: { from: day, to: day } }),
  ).toMatchObject([capped]);
  expect(cappedWeeks(trips, [period])).toMatchObject([capped]);
});
