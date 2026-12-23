import { expect, test } from "bun:test";

import {
  divideRounded,
  formatDollars,
  parseDollars,
} from "../src/core/money.ts";

test("dollars are parsed to exact cents", () => {
  expect(parseDollars("$2.90")).toBe(290);
  expect(parseDollars("$0.00")).toBe(0);
  expect(parseDollars("$123.05")).toBe(12305);
});

test.each(["", "2.90", "$2.9", "$2", "-$2.90", "$2.900", "$x.yz"])(
  "%p isn't a fare",
  (text) => {
    expect(parseDollars(text)).toBeNull();
  },
);

test("cents are formatted as dollars", () => {
  expect(formatDollars(290)).toBe("$2.90");
  expect(formatDollars(5)).toBe("$0.05");
  expect(formatDollars(-1205)).toBe("-$12.05");
});

test("halves round away from 0", () => {
  expect(divideRounded(5, 2)).toBe(3);
  expect(divideRounded(-5, 2)).toBe(-3);
  expect(divideRounded(7, 3)).toBe(2);
  expect(divideRounded(0, 3)).toBe(0);
});
