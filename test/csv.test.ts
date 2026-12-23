import { expect, test } from "bun:test";

import { parseCsv } from "../src/core/csv.ts";

function fields(text: string) {
  return parseCsv(text).map((row) => row.fields);
}

test("rows can end in any newline, or none", () => {
  const expected = [
    ["a", "b"],
    ["c", "d"],
  ];
  expect(fields("a,b\nc,d\n")).toEqual(expected);
  expect(fields("a,b\r\nc,d\r\n")).toEqual(expected);
  expect(fields("a,b\nc,d")).toEqual(expected);
});

test("fields can be empty, including the last one", () => {
  expect(fields("a,,c\n,,\n,b,")).toEqual([
    ["a", "", "c"],
    ["", "", ""],
    ["", "b", ""],
  ]);
});

test("quoted fields can have commas, quotes, and newlines", () => {
  expect(fields('"a,b","say ""hi""","x\ny"\n')).toEqual([
    ["a,b", 'say "hi"', "x\ny"],
  ]);
});

test("line numbers count blank lines and newlines in fields", () => {
  expect(parseCsv('a\n\n"b\nc"\nd\n').map((row) => row.line)).toEqual([
    1, 3, 5,
  ]);
});

test("a misplaced quote is an error with its line", () => {
  expect(() => parseCsv('a,b\nc,"d\n')).toThrow("line 2 has a misplaced quote");
  expect(() => parseCsv('a,b"c\n')).toThrow("line 1 has a misplaced quote");
});

test("an empty file has no rows", () => {
  expect(parseCsv("")).toEqual([]);
});
