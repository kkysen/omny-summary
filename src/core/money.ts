/** Whole cents, so sums are exact. */
export type Cents = number;

/** `numerator / denominator`, rounded to the nearest integer, with halves away from 0. */
export function divideRounded(numerator: number, denominator: number): number {
  const sign = Math.sign(numerator) * Math.sign(denominator);
  const n = Math.abs(numerator);
  const d = Math.abs(denominator);
  return sign * Math.floor((2 * n + d) / (2 * d));
}

export function sum(amounts: Iterable<Cents>): Cents {
  let total = 0;
  for (const amount of amounts) {
    total += amount;
  }
  return total;
}

/** Parse an amount like `$2.90`, or return `null` if it isn't one. */
export function parseDollars(text: string): Cents | null {
  const match = /^\$(\d+)\.(\d\d)$/.exec(text);
  return match ? Number(match[1]) * 100 + Number(match[2]) : null;
}

export function formatDollars(amount: Cents): string {
  const sign = amount < 0 ? "-" : "";
  const cents = Math.abs(amount);
  const wholeDollars = Math.floor(cents / 100);
  return `${sign}$${wholeDollars}.${String(cents % 100).padStart(2, "0")}`;
}
