import { mergePeriods, tripPeriod } from "./combine.ts";
import type { Export } from "./export.ts";
import {
  addDays,
  dateOf,
  daysBetween,
  earlier,
  later,
  type LocalDate,
  type LocalTime,
  offsetAtStartOf,
  type Period,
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

/**
 * What an export covers, which is at least its trips, or `null` if it doesn't say and has none.
 * It can't cover the future, even if that was asked for.
 */
export function exportPeriod(
  { trips, requested }: Export,
  now: LocalTime,
): Period | null {
  const actual = tripPeriod(trips);
  const start = requested?.start ?? actual?.start;
  const ends = [requested?.end, actual?.end].filter((end) => end !== undefined);
  return start === undefined || ends.length === 0
    ? null
    : { start, end: earlier(ends.reduce(later), now) };
}

/** What the exports don't cover yet, in pieces small enough to download, newest first. */
export function missingPieces(
  exports: readonly Export[],
  now: LocalTime,
): Piece[] {
  const tomorrow = addDays(dateOf(now), 1);
  const covered = mergePeriods(
    exports.flatMap((e) => exportPeriod(e, now) ?? []),
  );

  // These don't depend on the exports, so the pieces left stay the same as others arrive.
  const all = split(LAUNCH, tomorrow);
  const pieces: Piece[] = [];
  let start = startOf(LAUNCH);
  for (const period of covered) {
    if (period.start > start) {
      // Start a day early and end a day late, so pieces always overlap.
      pieces.push(
        ...fill(
          { start, end: period.start },
          addDays(dateOf(start), -1),
          addDays(dateOf(period.start), 2),
        ),
      );
    }
    start = later(start, period.end);
  }
  pieces.push(
    ...fill(
      { start, end: startOf(tomorrow) },
      addDays(dateOf(start), -NEWEST_OVERLAP_DAYS),
      tomorrow,
    ),
  );
  return pieces
    .sort((a, b) => (a.until < b.until ? 1 : -1))
    .map((piece, i) => ({ ...piece, fillsGap: i > 0 }));

  /** The parts of `all` in a gap, limited to `first` and `last`, or only one if that's enough. */
  function fill(gap: Period, first: LocalDate, last: LocalDate): Piece[] {
    const from = first > LAUNCH ? first : LAUNCH;
    const until = last < tomorrow ? last : tomorrow;
    const inGap = all.filter(
      (piece) =>
        startOf(piece.from) < gap.end && startOf(piece.until) > gap.start,
    );
    if (inGap.length > 1 && daysBetween(from, until) <= MAX_DAYS) {
      return [{ from, until, fillsGap: true }];
    }
    return inGap.map((piece) => ({
      ...piece,
      from: piece.from > from ? piece.from : from,
      until: piece.until < until ? piece.until : until,
    }));
  }

  function split(from: LocalDate, last: LocalDate): Piece[] {
    const split: Piece[] = [];
    let until = last;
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

/** A part of the user's history that's in their files. */
export interface ArrivedPart {
  readonly kind: "arrived";
  readonly period: Period;
  /** Can be 0, which shows that there's nothing to get. */
  readonly trips: number;
}

/** A part that still has to be downloaded. */
export interface MissingPart {
  readonly kind: "missing";
  readonly piece: Piece;
}

export type HistoryPart = ArrivedPart | MissingPart;

export interface History {
  /** Newest first. */
  readonly parts: readonly HistoryPart[];
  readonly missing: number;
  /** How many of the days since OMNY started the files cover. */
  readonly coveredDays: number;
  readonly totalDays: number;
}

/** Everything since OMNY started: what the exports have, and what's left to download. */
export function historyParts(
  exports: readonly Export[],
  now: LocalTime,
): History {
  const launch = startOf(LAUNCH);
  const today = startOf(dateOf(now));
  const all = exports.flatMap((e) => {
    const period = exportPeriod(e, now);
    return period ? [{ period, trips: e.trips.length }] : [];
  });
  // One that's inside another doesn't add anything. Of the same ones, keep the first.
  const arrived = all.filter(
    ({ period }, i) =>
      !all.some(
        (other, j) =>
          i !== j &&
          other.period.start <= period.start &&
          other.period.end >= period.end &&
          (j < i ||
            other.period.start !== period.start ||
            other.period.end !== period.end),
      ),
  );
  const covered = mergePeriods(all.map(({ period }) => period));
  const isUpToDate = covered.some(({ end }) => end >= today);
  // The newest piece is always there, but there's no need for it again on the same day.
  const missing = missingPieces(exports, now).filter(
    ({ fillsGap }) => fillsGap || !isUpToDate,
  );
  const parts: HistoryPart[] = [
    ...arrived.map(({ period, trips }) => ({
      kind: "arrived" as const,
      period,
      trips,
    })),
    ...missing.map((piece) => ({ kind: "missing" as const, piece })),
  ];
  const endOf = (part: HistoryPart) =>
    part.kind === "arrived" ? part.period.end : startOf(part.piece.until);
  return {
    parts: parts.sort((a, b) =>
      endOf(a) < endOf(b) ? 1 : endOf(a) > endOf(b) ? -1 : 0,
    ),
    missing: missing.length,
    coveredDays: covered.reduce(
      (days, { start, end }) =>
        days + Math.max(0, daysBetween(later(start, launch), end)),
      0,
    ),
    totalDays: daysBetween(launch, now),
  };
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
