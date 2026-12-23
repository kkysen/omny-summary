import { mergePeriods, tripPeriod } from "./combine.ts";
import type { Export } from "./export.ts";
import {
  addDays,
  dateOf,
  earlier,
  later,
  type LocalDate,
  type LocalTime,
  offsetAtStartOf,
  startOf,
} from "./time.ts";

/** What to ask OMNY for in one download. */
export interface Piece {
  readonly from: LocalDate;
  /** The day after the last one, since a download ends as this day starts. */
  readonly until: LocalDate;
  /**
   * If the exports have a gap here, so the download is worth keeping even without new trips:
   * it shows that there's nothing to get.
   * The newest piece is never one, since it's asked for every time.
   */
  readonly fillsGap: boolean;
}

export const OMNY = "https://omny.info";

/** When OMNY started, so there are no trips before it. */
const LAUNCH = "2019-05-31" as LocalDate;

/** OMNY allows about a year in each download. */
const MAX_DAYS = 365;

/** How far to go back into what's already covered, for trips that OMNY added late. */
const NEWEST_OVERLAP_DAYS = 7;

/** What the exports don't cover yet, in pieces small enough to download, newest first. */
export function missingPieces(
  exports: readonly Export[],
  now: LocalTime,
): Piece[] {
  const tomorrow = addDays(dateOf(now), 1);
  const covered = mergePeriods(
    exports.flatMap(({ trips, requested }) => {
      const actual = tripPeriod(trips);
      const start = requested?.start ?? actual?.start;
      const ends = [requested?.end, actual?.end].filter(
        (end) => end !== undefined,
      );
      return start === undefined || ends.length === 0
        ? []
        : [{ start, end: earlier(ends.reduce(later), now) }];
    }),
  );

  const pieces: Piece[] = [];
  let start = startOf(LAUNCH);
  for (const period of covered) {
    if (period.start > start) {
      // Start a day early and end a day late, so pieces always overlap.
      pieces.push(
        ...split(addDays(dateOf(start), -1), addDays(dateOf(period.start), 2)),
      );
    }
    start = later(start, period.end);
  }
  pieces.push(...split(addDays(dateOf(start), -NEWEST_OVERLAP_DAYS), tomorrow));
  return pieces
    .sort((a, b) => (a.until < b.until ? 1 : -1))
    .map((piece, i) => ({ ...piece, fillsGap: i > 0 }));

  function split(first: LocalDate, last: LocalDate): Piece[] {
    const from = first > LAUNCH ? first : LAUNCH;
    const split: Piece[] = [];
    let until = last < tomorrow ? last : tomorrow;
    for (;;) {
      const yearBefore = addDays(until, -MAX_DAYS);
      if (yearBefore <= from) {
        return [...split, { from, until, fillsGap: true }];
      }
      split.push({ from: yearBefore, until, fillsGap: true });
      until = addDays(yearBefore, 1);
    }
  }
}

/**
 * Everything, even what the exports already cover.
 * Exports can be missing trips on cards that were added to the account later.
 */
export function allPieces(exports: readonly Export[], now: LocalTime): Piece[] {
  const gaps = missingPieces(exports, now).filter(({ fillsGap }) => fillsGap);
  return missingPieces([], now).map((piece, i) => ({
    ...piece,
    fillsGap:
      i > 0 &&
      gaps.some(({ from, until }) => from < piece.until && piece.from < until),
  }));
}

/** The link to download a piece, which only works in a browser that's signed in to OMNY. */
export function downloadUrl({ from, until }: Piece, site = OMNY): string {
  const url = new URL("/download-history/csv/Trips", site);
  const time = (date: LocalDate) =>
    `${date}T00:00:00${offsetAtStartOf(date)}[America/New_York]`;
  url.searchParams.set("historyFilters[dateMode]", "DATE_RANGE");
  url.searchParams.set("historyFilters[startDateTime]", time(from));
  url.searchParams.set("historyFilters[endDateTime]", time(until));
  return url.href;
}

/** What's wrong if `exports` isn't what was asked for, or `null` if it's right. */
export function pieceProblem(
  { from, until }: Piece,
  exports: readonly Export[],
  now: LocalTime,
): string | null {
  const [only, ...others] = exports;
  if (!only || others.length > 0) {
    return `OMNY sent ${exports.length} exports instead of one`;
  }
  const { requested } = only;
  if (!requested) {
    return "OMNY's file doesn't say what dates it covers";
  }
  // The end is limited to when OMNY made the file, whose clock may be a little behind.
  const isUntilNow = startOf(until) > now;
  const isWhole = isUntilNow
    ? dateOf(requested.end) >= addDays(dateOf(now), -1)
    : requested.end >= startOf(until);
  return requested.start === startOf(from) && isWhole
    ? null
    : `OMNY sent other dates: ${requested.start} to ${requested.end}`;
}
