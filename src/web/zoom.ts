/**
 * The columns of a graph that are shown, from `start` until before `end`.
 * They can be fractions, so that many small steps add up.
 */
export interface View {
  readonly start: number;
  readonly end: number;
}

/** The fewest columns to zoom in to. */
export const MIN_COLUMNS = 4;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function fullView(count: number): View {
  return { start: 0, end: count };
}

export function isFull({ start, end }: View, count: number): boolean {
  return end - start >= count;
}

function moveTo(start: number, size: number, count: number): View {
  const inside = clamp(start, 0, count - size);
  return { start: inside, end: inside + size };
}

/** Zoom in by `factor`, or out if it's below 1. What's `at` stays there, from 0 at the left to 1 at the right. */
export function zoom(
  { start, end }: View,
  count: number,
  factor: number,
  at: number,
): View {
  const size = end - start;
  const newSize = clamp(size / factor, Math.min(MIN_COLUMNS, count), count);
  return moveTo(start + at * (size - newSize), newSize, count);
}

/** Move later by a number of columns, or earlier if it's below 0. */
export function pan({ start, end }: View, count: number, by: number): View {
  return moveTo(start + by, end - start, count);
}

/** Move only as far as it takes to show column `i`. */
export function reveal(view: View, count: number, i: number): View {
  const { start, end } = view;
  if (i < start) {
    return pan(view, count, i - start);
  }
  return i + 1 > end ? pan(view, count, i + 1 - end) : view;
}

/** The nearest view of only whole columns. */
export function wholeColumns({ start, end }: View, count: number): View {
  return moveTo(Math.round(start), Math.round(end - start), count);
}
