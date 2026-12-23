import { expect, test } from "bun:test";

import { cardsIn } from "../src/core/cards.ts";
import type { Export, Trip } from "../src/core/export.ts";
import { countByHour } from "../src/core/ride-times.ts";
import { summarize } from "../src/core/summary.ts";
import type { LocalDate, LocalTime, Period } from "../src/core/time.ts";
import { checkWeeklyCaps, currentWeeks } from "../src/core/weekly-cap.ts";
import { currentWeekNote } from "../src/display/current-week.ts";
import { oddChargesMessage } from "../src/display/odd-charges.ts";
import { rides } from "./exports.ts";

const PERIOD: Period = {
  start: "2026-02-01 00:00:00" as LocalTime,
  end: "2026-03-31 00:00:00" as LocalTime,
};

function weeksAt(trips: readonly Trip[], asOf: string) {
  return currentWeeks(trips, [PERIOD], asOf as LocalTime);
}

/** One ride a day at 8 AM, from March 2, 2026. */
function daily(...fares: number[]): Trip[] {
  return rides(
    ...fares.map(
      (fare, i) =>
        [`2026-03-${String(i + 2).padStart(2, "0")} 08:00`, fare] as const,
    ),
  );
}

test("the week in progress", () => {
  const trips = daily(300, 300);
  expect(weeksAt(trips, "2026-03-03 09:00:00")).toEqual([
    {
      card: "CARD-A",
      start: "2026-03-02" as LocalDate,
      end: "2026-03-08" as LocalDate,
      rides: 2,
      spent: 600,
      cap: 3500,
      // $29 more is 9 full fares and one for $2.
      ridesUntilFree: 10,
    },
  ]);
  // Its last day, and the day after that.
  expect(weeksAt(trips, "2026-03-08 23:59:59")).toHaveLength(1);
  expect(weeksAt(trips, "2026-03-09 00:00:00")).toEqual([]);
  // Only the first ride had happened.
  expect(weeksAt(trips, "2026-03-02 09:00:00")[0]?.spent).toBe(300);
});

test("rides are free once the cap is reached", () => {
  const day = (fare: number, hour: number) =>
    [`2026-03-02 ${String(hour).padStart(2, "0")}:00`, fare] as const;
  const full = Array.from({ length: 11 }, (_, i) => day(300, i));
  const at = "2026-03-02 23:59:59";
  expect(weeksAt(rides(...full), at)[0]?.ridesUntilFree).toBe(1);
  const capped = rides(...full, day(200, 12), day(0, 13));
  expect(weeksAt(capped, at)[0]).toMatchObject({
    spent: 3500,
    ridesUntilFree: 0,
  });
});

test("each card has its own week", () => {
  const [first, second] = daily(300, 300);
  if (!first || !second) {
    throw new Error("missing rides");
  }
  const weeks = weeksAt(
    [first, { ...second, card: "CARD-B" }],
    "2026-03-09 09:00:00",
  );
  expect(weeks.map(({ card, end }) => [card, end])).toEqual([
    ["CARD-B", "2026-03-09"],
  ]);
});

function exportOf(trips: readonly Trip[]): Export {
  return { source: "test", trips, requested: null };
}

test("the note says how old it is", () => {
  const summary = summarize([exportOf(daily(300, 300))]);
  const note = (today: string) => currentWeekNote(summary, today as LocalDate);
  expect(note("2026-03-08")).toBe(
    "As of Mar 03, 2026 8:00 AM, when your newest export ends.",
  );
  expect(note("2026-03-09")).toContain("That week is over now");
});

test("what splitting rides between cards cost", () => {
  // 14 rides in a day are $35 on one card, but $42 on two.
  const trips = rides(
    ...Array.from(
      { length: 14 },
      (_, i) => [`2026-03-02 ${10 + i}:00`, 300] as const,
    ),
  ).map((ride, i) => ({ ...ride, card: i % 2 === 0 ? "CARD-A" : "CARD-B" }));
  expect(cardsIn(summarize([exportOf(trips)]))).toMatchObject({
    cards: [
      { card: "CARD-A", rides: 7, totalFare: 2100 },
      { card: "CARD-B", rides: 7, totalFare: 2100 },
    ],
    splitCost: 700,
  });
  const one = trips.map((ride) => ({ ...ride, card: "CARD-A" }));
  expect(cardsIn(summarize([exportOf(one)])).splitCost).toBe(0);
});

test("rides by weekday and hour", () => {
  // A Monday, and the Sunday after it.
  const counts = countByHour(
    rides(
      ["2026-03-02 00:59", 300],
      ["2026-03-08 23:00", 300],
      ["2026-03-08 23:30", 300],
    ),
  );
  expect(counts[0]?.[0]).toBe(1);
  expect(counts[6]?.[23]).toBe(2);
  expect(counts.flat()).toHaveLength(7 * 24);
});

test("the message to OMNY only has rides that cost too much", () => {
  const { differences } = checkWeeklyCaps(daily(300, 350, 100), [PERIOD]);
  expect(differences).toHaveLength(2);
  const message = oddChargesMessage(differences);
  expect(message).toContain(
    "- Mar 03, 2026 8:00 AM, charged $3.50, reference REF CARD-A 2026-03-03 08:00:00: should have been $3.00, for the week that started on Mar 02, 2026",
  );
  expect(message).not.toContain("$1.00");
  expect(oddChargesMessage(differences.slice(1))).toBeNull();
});
