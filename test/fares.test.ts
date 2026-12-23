import { describe, expect, test } from "bun:test";

import { fareRulesOn, isInWeek, UnknownFareError } from "../src/core/fares.ts";
import { type LocalDate, parseLocalDate } from "../src/core/time.ts";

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
