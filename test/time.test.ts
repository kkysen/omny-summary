import { describe, expect, test } from "bun:test";

import { parseLocalDate, parseTripTime, weekday } from "../src/core/time.ts";

describe("parseTripTime", () => {
  test.each([
    [
      "newer exports are already in New York time",
      "2025-07-01 08:30:15",
      "2025-07-01 08:30:15",
    ],
    [
      "older exports are in UTC, in summer",
      "2025-07-01T12:30:15+00:00",
      "2025-07-01 08:30:15",
    ],
    [
      "older exports are in UTC, in winter",
      "2025-01-01T13:30:15+00:00",
      "2025-01-01 08:30:15",
    ],
    [
      "UTC can be the next day",
      "2025-01-01T03:00:00+00:00",
      "2024-12-31 22:00:00",
    ],
    [
      "midnight is 00, not 24",
      "2025-01-01T05:00:00+00:00",
      "2025-01-01 00:00:00",
    ],
    ["Z is UTC", "2025-01-01T13:30:15Z", "2025-01-01 08:30:15"],
    ["other offsets work", "2025-01-01T08:30:15-05:00", "2025-01-01 08:30:15"],
    [
      "just before clocks go forward",
      "2025-03-09T06:59:59+00:00",
      "2025-03-09 01:59:59",
    ],
    [
      "just after clocks go forward",
      "2025-03-09T07:00:00+00:00",
      "2025-03-09 03:00:00",
    ],
    [
      "the first 1:30 AM when clocks go back",
      "2025-11-02T05:30:00+00:00",
      "2025-11-02 01:30:00",
    ],
    [
      "the second 1:30 AM when clocks go back",
      "2025-11-02T06:30:00+00:00",
      "2025-11-02 01:30:00",
    ],
  ])("%s", (_, text, expected) => {
    expect<string | null>(parseTripTime(text)).toBe(expected);
  });

  test.each([
    "",
    "yesterday",
    "2025-02-30 08:00:00",
    "2025-13-01 08:00:00",
    "2025-01-01 25:00:00",
    "2025-01-01 24:00:00",
    "2025-01-01",
    "2025-01-01T08:00:00",
  ])("%p isn't a time", (text) => {
    expect(parseTripTime(text)).toBeNull();
  });
});

test("weekdays start on Monday", () => {
  const weekdays = ["2025-03-03", "2025-03-08", "2025-03-09"].map((text) => {
    const date = parseLocalDate(text);
    return date && weekday(date);
  });
  expect(weekdays).toEqual([0, 5, 6]);
});
