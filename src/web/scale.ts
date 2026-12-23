import type { Measure } from "../display/measures.ts";

const TARGET_TICKS = 4;

/**
 * Round numbers from 0 to at least `max`, evenly spaced, for the labels of an axis.
 * They're whole numbers, so they're exact as either counts or cents.
 */
export function niceTicks(max: number): number[] {
  const roughStep = Math.max(1, max / TARGET_TICKS);
  const power = 10 ** Math.floor(Math.log10(roughStep));
  // 2.5 isn't whole when the power is 1.
  const multiples = power === 1 ? [1, 2, 5, 10] : [1, 2, 2.5, 5, 10];
  const multiple = multiples.find((n) => n * power >= roughStep) ?? 10;
  const step = multiple * power;
  const count = Math.max(1, Math.ceil(max / step));
  return Array.from({ length: count + 1 }, (_, i) => i * step);
}

/** Labels for `ticks`, with cents only if one of them needs it. */
export function tickLabels(
  ticks: readonly number[],
  unit: Measure["unit"],
): string[] {
  if (unit === "count") {
    return ticks.map((tick) => tick.toLocaleString("en-US"));
  }
  const digits = ticks.every((tick) => tick % 100 === 0) ? 0 : 2;
  return ticks.map(
    (tick) =>
      `$${(tick / 100).toLocaleString("en-US", {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      })}`,
  );
}
