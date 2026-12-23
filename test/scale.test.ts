import { expect, test } from "bun:test";

import { niceTicks, tickLabels } from "../src/web/scale.ts";

test.each([
  [0, [0, 1]],
  [1, [0, 1]],
  [3, [0, 1, 2, 3]],
  [7, [0, 2, 4, 6, 8]],
  [73, [0, 20, 40, 60, 80]],
  [100, [0, 25, 50, 75, 100]],
  [290, [0, 100, 200, 300]],
  [13_050, [0, 5000, 10_000, 15_000]],
])("ticks up to %d", (max, expected) => {
  expect(niceTicks(max)).toEqual(expected);
});

test("ticks are always whole, evenly spaced, and high enough", () => {
  for (let max = 1; max < 20_000; max += 7) {
    const ticks = niceTicks(max);
    const step = ticks[1] ?? 0;
    expect(ticks).toEqual(ticks.map((_, i) => i * step));
    expect(Number.isInteger(step)).toBe(true);
    expect(ticks.at(-1)).toBeGreaterThanOrEqual(max);
    expect(ticks.at(-2)).toBeLessThan(max);
    expect(ticks.length).toBeLessThanOrEqual(5);
  }
});

test("labels have cents only if one needs them", () => {
  expect(tickLabels([0, 1000, 2000], "count")).toEqual(["0", "1,000", "2,000"]);
  expect(tickLabels([0, 100_000], "money")).toEqual(["$0", "$1,000"]);
  expect(tickLabels([0, 50, 100], "money")).toEqual([
    "$0.00",
    "$0.50",
    "$1.00",
  ]);
});
