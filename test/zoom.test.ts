import { expect, test } from "bun:test";

import {
  fullView,
  isFull,
  MIN_COLUMNS,
  pan,
  reveal,
  wholeColumns,
  zoom,
} from "../src/web/zoom.ts";

test("zooming keeps what's under the pointer there", () => {
  expect(zoom(fullView(100), 100, 2, 0.5)).toEqual({ start: 25, end: 75 });
  expect(zoom(fullView(100), 100, 2, 0)).toEqual({ start: 0, end: 50 });
  expect(zoom(fullView(100), 100, 2, 1)).toEqual({ start: 50, end: 100 });
  // Zooming out near the edge stays inside.
  expect(zoom({ start: 0, end: 10 }, 100, 0.5, 1)).toEqual({
    start: 0,
    end: 20,
  });
});

test("zooming stops at a few columns, and at all of them", () => {
  const { start, end } = zoom(fullView(100), 100, 1e9, 0.5);
  expect(end - start).toBe(MIN_COLUMNS);
  expect(zoom({ start: 5, end: 10 }, 100, 1e-9, 0.5)).toEqual(fullView(100));
  // There's nothing to zoom in to.
  expect(zoom(fullView(2), 2, 5, 0.5)).toEqual(fullView(2));
  expect(isFull(fullView(2), 2)).toBe(true);
});

test("many small steps add up", () => {
  let view = fullView(20);
  for (let i = 0; i < 100; i++) {
    view = zoom(view, 20, 1.01, 0.5);
  }
  expect(view.end - view.start).toBeCloseTo(20 / 1.01 ** 100);
});

test("moving stops at the edges", () => {
  expect(pan({ start: 5, end: 10 }, 20, 3)).toEqual({ start: 8, end: 13 });
  expect(pan({ start: 5, end: 10 }, 20, -30)).toEqual({ start: 0, end: 5 });
  expect(pan({ start: 5, end: 10 }, 20, 30)).toEqual({ start: 15, end: 20 });
});

test("a column is shown by moving as little as possible", () => {
  const view = { start: 5, end: 10 };
  expect(reveal(view, 20, 7)).toEqual(view);
  expect(reveal(view, 20, 4)).toEqual({ start: 4, end: 9 });
  expect(reveal(view, 20, 10)).toEqual({ start: 6, end: 11 });
});

test("only whole columns are shown, and never past the end", () => {
  expect(wholeColumns({ start: 5.5, end: 10 }, 10)).toEqual({
    start: 5,
    end: 10,
  });
  expect(wholeColumns({ start: 1.4, end: 6.5 }, 10)).toEqual({
    start: 1,
    end: 6,
  });
});
