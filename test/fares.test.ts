import { describe, expect, test } from "bun:test";

import {
  fareRulesOn,
  isInWeek,
  markHalfFares,
  UnknownFareError,
} from "../src/core/fares.ts";
import { type LocalDate, parseLocalDate } from "../src/core/time.ts";
import { rides } from "./exports.ts";

function date(text: string): LocalDate {
  const parsed = parseLocalDate(text);
  if (parsed === null) {
    throw new Error(`invalid date in a test: ${text}`);
  }
  return parsed;
}

test.each([
  ["2019-05-31", 275, null],
  ["2022-02-27", 275, null],
  ["2022-02-28", 275, 3300],
  ["2023-08-19", 275, 3300],
  ["2023-08-20", 290, 3400],
  ["2026-01-03", 290, 3400],
  ["2026-01-04", 300, 3500],
])("on %s, the fare is %p and the cap is %p", (day, fare, weeklyCap) => {
  expect(fareRulesOn(date(day))).toMatchObject({ fare, weeklyCap });
});

test("there's no fare before OMNY launched", () => {
  expect(() => fareRulesOn(date("2019-05-30"))).toThrow(UnknownFareError);
});

describe("isInWeek", () => {
  test("weeks were Monday to Sunday", () => {
    // 2023-03-08 is a Wednesday.
    expect(isInWeek(date("2023-03-08"), date("2023-03-12"))).toBe(true);
    expect(isInWeek(date("2023-03-08"), date("2023-03-13"))).toBe(false);
  });

  test("weeks are now 7 days from the first ride", () => {
    expect(isInWeek(date("2025-03-05"), date("2025-03-11"))).toBe(true);
    expect(isInWeek(date("2025-03-05"), date("2025-03-12"))).toBe(false);
  });
});

describe("markHalfFares", () => {
  const isHalf = (...rows: Parameters<typeof rides>) =>
    markHalfFares(rides(...rows)).map((ride) => ride.isHalfFare ?? false);

  test("free and partial rides are like the ones before them", () => {
    expect(
      isHalf(
        ["2025-03-01 08:00", 290],
        ["2025-03-02 08:00", 100],
        ["2025-03-20 08:00", 145],
        ["2025-03-21 08:00", 105],
        ["2025-03-22 08:00", 0],
        ["2026-03-22 08:00", 150],
        ["2026-04-22 08:00", 300],
        ["2026-04-23 08:00", 0],
      ),
    ).toEqual([false, false, true, true, true, true, false, false]);
  });

  test("the first rides are like the next one if they're free", () => {
    expect(isHalf(["2026-03-01 08:00", 0], ["2026-03-09 08:00", 150])).toEqual([
      true,
      true,
    ]);
    expect(isHalf(["2026-03-01 08:00", 0])).toEqual([false]);
  });

  test("the rest of a full-fare cap isn't a half fare", () => {
    expect(isHalf(["2026-03-01 08:00", 200])).toEqual([false]);
    expect(isHalf(["2025-03-01 08:00", 210])).toEqual([false]);
  });

  test("each card is separate", () => {
    const [full, free] = rides(
      ["2026-03-01 08:00", 300],
      ["2026-03-02 08:00", 0],
    );
    const [half] = rides(["2026-03-01 09:00", 150]);
    if (!full || !free || !half) {
      throw new Error("no rides");
    }
    const marked = markHalfFares([full, { ...half, card: "CARD-B" }, free]);
    expect(marked.map((ride) => ride.isHalfFare ?? false)).toEqual([
      false,
      true,
      false,
    ]);
  });
});
