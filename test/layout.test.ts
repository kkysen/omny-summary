import { expect, test } from "bun:test";

import { bar, Layout } from "../src/cli/layout.ts";

test.each([
  [0, 10, 4, ""],
  [10, 10, 4, "████"],
  [5, 10, 3, "█▌"],
  [1, 1000, 4, "▏"],
  [1, 10, 0, ""],
  [0, 0, 4, ""],
])("a bar for %d of %d in %d columns", (value, max, width, expected) => {
  expect(bar(value, max, width)).toBe(expected);
});

const COLUMNS = [
  { header: "Name" },
  { header: "Rides", align: "right" },
] as const;
const ROWS = [
  { cells: ["Subway", "1,000"], bar: 1000 },
  { cells: ["Bus", "500"], bar: 500 },
];

function table(width: number | null, color = false) {
  return new Layout({ width, color }).table(COLUMNS, ROWS);
}

test("a table without a terminal has no bars", () => {
  expect(table(null)).toEqual([
    "  Name    Rides",
    "  Subway  1,000",
    "  Bus       500",
  ]);
});

test("bars fill what's left of the terminal", () => {
  expect(table(25)).toEqual([
    "  Name    Rides",
    "  Subway  1,000  ████████",
    "  Bus       500  ████",
  ]);
  expect(table(24)).toEqual(table(null));
});

test("a table that doesn't fit has a line for each cell", () => {
  expect(table(14)).toEqual([
    "  Subway",
    "    Rides:",
    "    1,000",
    "  Bus",
    "    Rides: 500",
  ]);
});

test("colors don't change the alignment", () => {
  const layout = new Layout({ width: null, color: true });
  const cell = layout.style("green", "500");
  expect(cell).not.toBe("500");
  const lines = layout.table(
    COLUMNS,
    [ROWS[0], { cells: ["Bus", cell] }].flatMap((row) => row ?? []),
  );
  expect(lines.map((line) => Bun.stripANSI(line))).toEqual(table(null));
});

test("notes wrap, but only in a terminal", () => {
  const note = "one two three";
  expect(new Layout({ width: 10, color: false }).note(note)).toEqual([
    "  one two",
    "  three",
  ]);
  expect(new Layout({ width: null, color: false }).note(note)).toEqual([
    "  one two three",
  ]);
});
