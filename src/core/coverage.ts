import { tripPeriod } from "./combine.ts";
import type { Export, Trip } from "./export.ts";
import { later, type LocalTime } from "./time.ts";

/**
 * How recent the data is, or `null` without any trips or dates.
 * This can be after the last trip, since an export says what dates it was for.
 */
export function coveredUntil(exports: readonly Export[]): LocalTime | null {
  let until: LocalTime | null = null;
  for (const { trips, requested } of exports) {
    for (const end of [requested?.end, tripPeriod(trips)?.end]) {
      if (end !== undefined) {
        until = until ? later(until, end) : end;
      }
    }
  }
  return until;
}

/**
 * Which groups of trips are all in the other groups too, by index.
 * If groups are the same, all but one of them are returned, so it's never all of the copies.
 */
export function redundantGroups(
  groups: readonly (readonly Trip[])[],
): Set<number> {
  const keyOf = ({ card, time }: Trip) => `${card} ${time}`;
  const counts = new Map<string, number>();
  for (const trips of groups) {
    for (const key of new Set(trips.map(keyOf))) {
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }

  const redundant = new Set<number>();
  // Smallest first, so the ones left are the largest.
  const smallestFirst = [...groups.entries()].sort(
    ([, a], [, b]) => a.length - b.length,
  );
  for (const [i, trips] of smallestFirst) {
    const keys = new Set(trips.map(keyOf));
    if ([...keys].every((key) => (counts.get(key) ?? 0) > 1)) {
      redundant.add(i);
      for (const key of keys) {
        counts.set(key, (counts.get(key) ?? 0) - 1);
      }
    }
  }
  return redundant;
}
