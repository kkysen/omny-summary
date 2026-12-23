import { combineTrips, mergePeriods } from "./combine.ts";
import { exportPeriod } from "./download.ts";
import type { Export, Trip } from "./export.ts";
import { type Cents, sum } from "./money.ts";
import { countByHour, hourOf } from "./ride-times.ts";
import { NoTripsError, summarize, type Summary } from "./summary.ts";
import {
  addDays,
  dateOf,
  type DateRange,
  daysBetween,
  type LocalDate,
  type LocalTime,
  weekday,
} from "./time.ts";
import { coveredDates } from "./trends.ts";
import { type CappedWeek, cappedWeeks } from "./weekly-cap.ts";

export interface DateSpan {
  readonly from: LocalDate;
  readonly to: LocalDate;
  readonly days: number;
}

export interface CalendarDay {
  readonly date: LocalDate;
  /** `null` if there's no data for it, such as when it hasn't happened yet. */
  readonly rides: number | null;
}

/** The most rides in a number of days in a row. */
export interface BusiestSpan extends DateSpan {
  readonly rides: number;
}

/** A week from Monday to Sunday, not one of the weekly cap's. */
export interface CalendarWeek {
  readonly monday: LocalDate;
  readonly rides: number;
  /** For every trip. */
  readonly fare: Cents;
}

export const STYLES = [
  "Night Owl",
  "Early Bird",
  "Commuter",
  "Weekend Rider",
  "Bus Fan",
  "All-Rounder",
] as const;
export type StyleName = (typeof STYLES)[number];

export interface StyleShare {
  readonly name: Exclude<StyleName, "All-Rounder">;
  /** The rides that count toward it. */
  readonly rides: number;
  /** How many percent of the rides it takes. */
  readonly needed: number;
}

export interface YearComparison {
  /** How many dates have data in both years, which are the only ones compared. */
  readonly days: number;
  readonly rides: number;
  readonly lastRides: number;
  readonly fare: Cents;
  readonly lastFare: Cents;
}

/** A year of rides. As in `Summary`, rides are on the subway and buses, without transfers. */
export interface Wrapped {
  readonly year: number;
  readonly summary: Summary;
  /** The last day of the year, or of the data if the year isn't over. */
  readonly to: LocalDate;
  /** If the year isn't over. */
  readonly isSoFar: boolean;
  /** The dates up to `to` that aren't in the exports. */
  readonly missing: readonly DateSpan[];
  /** How many days have data, since the first trip. */
  readonly days: number;
  /** Every day of the year. */
  readonly calendar: readonly CalendarDay[];
  /** From January to December. */
  readonly monthRides: readonly number[];
  /** The hour that a day starts at for `busiestDay` and `busiestWeek`, so 0 is midnight. */
  readonly dayStart: number;
  /** These are `null` without any rides. */
  readonly busiestDay: { date: LocalDate; rides: number } | null;
  /** Any 7 days in a row, starting on one with rides. It's shorter at the end of the year or the data. */
  readonly busiestWeek: BusiestSpan | null;
  /** 0 is January. */
  readonly busiestMonth: { month: number; rides: number } | null;
  readonly ridingStreak: DateSpan | null;
  readonly restStreak: DateSpan | null;
  /** By weekday and hour. */
  readonly hours: readonly (readonly number[])[];
  readonly topHour: { hour: number; rides: number } | null;
  /** From midnight to 5 AM. */
  readonly lateNightRides: number;
  /** By the time of day, where a day starts at 5 AM, so 1 AM is later than 11 PM. */
  readonly earliest: LocalTime | null;
  readonly latest: LocalTime | null;
  readonly style: StyleName;
  readonly styleShares: readonly StyleShare[];
  /** Of the whole weeks with rides that have data for every day. */
  readonly cheapestWeek: CalendarWeek | null;
  readonly priciestWeek: CalendarWeek | null;
  readonly freeRides: number;
  /** The capped week that saved the most. */
  readonly bestCap: CappedWeek | null;
  readonly fastestCap: CappedWeek | null;
  /** The day of the week that the cap is usually reached on, where 1 is the first. */
  readonly usualCapDay: number | null;
  /** `null` if there's no data for the same dates last year. */
  readonly lastYear: YearComparison | null;
}

/** When a night of riding ends, and the next day starts. */
const DAY_START_HOUR = 5;

function yearOf(date: LocalDate | LocalTime): number {
  return Number(date.slice(0, 4));
}

/** The years with trips, newest first. */
export function yearsWithTrips(exports: readonly Export[]): number[] {
  const years = exports.flatMap(({ trips }) =>
    trips.map(({ time }) => yearOf(time)),
  );
  return [...new Set(years)].sort((a, b) => b - a);
}

/** This year, or the newest one with trips. */
export function defaultYear(exports: readonly Export[], now: LocalTime) {
  const thisYear = yearOf(now);
  const years = yearsWithTrips(exports);
  return years.includes(thisYear) ? thisYear : (years[0] ?? thisYear);
}

function rangeOf(year: number): { from: LocalDate; to: LocalDate } {
  return {
    from: `${year}-01-01` as LocalDate,
    to: `${year}-12-31` as LocalDate,
  };
}

function datesIn({ from, to }: { from: LocalDate; to: LocalDate }) {
  const dates: LocalDate[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    dates.push(date);
  }
  return dates;
}

/** The one with the highest value, or the first of them if there are several. */
function maxBy<T>(items: readonly T[], valueOf: (item: T) => number): T | null {
  let best: T | null = null;
  for (const item of items) {
    if (best === null || valueOf(item) > valueOf(best)) {
      best = item;
    }
  }
  return best;
}

/** Runs of dates next to each other that are all `matching`. `dates` are in order. */
function spans(
  dates: readonly LocalDate[],
  isMatching: (date: LocalDate) => boolean,
): DateSpan[] {
  const found: DateSpan[] = [];
  for (const date of dates.filter(isMatching)) {
    const last = found.at(-1);
    if (last && addDays(last.to, 1) === date) {
      found[found.length - 1] = {
        from: last.from,
        to: date,
        days: last.days + 1,
      };
    } else {
      found.push({ from: date, to: date, days: 1 });
    }
  }
  return found;
}

function clock(time: LocalTime): string {
  const hour = (hourOf(time) + 24 - DAY_START_HOUR) % 24;
  return `${String(hour).padStart(2, "0")}${time.slice(13)}`;
}

function styleShares(rides: readonly Trip[]): StyleShare[] {
  const count = (isIn: (hour: number, day: number, ride: Trip) => boolean) =>
    rides.filter((ride) =>
      isIn(hourOf(ride.time), weekday(dateOf(ride.time)), ride),
    ).length;
  return [
    {
      name: "Night Owl",
      rides: count((hour) => hour >= 22 || hour < DAY_START_HOUR),
      needed: 20,
    },
    {
      name: "Early Bird",
      rides: count((hour) => hour >= DAY_START_HOUR && hour < 8),
      needed: 20,
    },
    {
      name: "Commuter",
      rides: count(
        (hour, day) =>
          day < 5 && ((hour >= 7 && hour < 10) || (hour >= 16 && hour < 19)),
      ),
      needed: 45,
    },
    // Without a preference, it would be 2 of 7 days, or 29%.
    { name: "Weekend Rider", rides: count((_, day) => day >= 5), needed: 40 },
    {
      name: "Bus Fan",
      rides: count((_, __, ride) => ride.mode === "Bus"),
      needed: 50,
    },
  ];
}

/** The one that's furthest past what it takes. */
function styleOf(shares: readonly StyleShare[], rides: number): StyleName {
  const reached = shares.filter(
    (share) => rides > 0 && share.rides * 100 >= share.needed * rides,
  );
  return (
    maxBy(reached, (share) => share.rides / share.needed)?.name ?? "All-Rounder"
  );
}

function median(sorted: readonly number[]): number | null {
  return sorted[Math.floor((sorted.length - 1) / 2)] ?? null;
}

export function wrap(
  exports: readonly Export[],
  year: number,
  now: LocalTime,
  dayStart = 0,
): Wrapped {
  const range = rangeOf(year);
  const summary = summarize(exports, range satisfies DateRange);
  const allTrips = combineTrips(exports);
  const [firstTrip] = allTrips;
  if (!firstTrip) {
    throw new NoTripsError(range);
  }

  const inExports = coveredDates(
    mergePeriods(exports.flatMap((e) => exportPeriod(e, now) ?? [])),
  );
  // Before their first trip, someone wasn't riding less, but not using OMNY yet.
  const firstDate = dateOf(firstTrip.time);
  const hasData = (date: LocalDate) => date >= firstDate && inExports.has(date);

  const isSoFar = year >= yearOf(now);
  const dates = datesIn(range);
  const to = (isSoFar ? dates.findLast(hasData) : null) ?? range.to;
  const covered = dates.filter(hasData);

  const { rides, trips } = summary;
  const ridesByDate = Map.groupBy(rides, ({ time }) => dateOf(time));
  const ridesOn = (date: LocalDate) => ridesByDate.get(date)?.length ?? 0;
  // Not only this year's, since the last day can end in the next one.
  const ridesByDay = Map.groupBy(summary.allRides, ({ time }) =>
    hourOf(time) < dayStart ? addDays(dateOf(time), -1) : dateOf(time),
  );
  const ridesOnDay = (date: LocalDate) => ridesByDay.get(date)?.length ?? 0;
  const ridingDays = dates.filter((date) => ridesOnDay(date) > 0);
  const busiestWeeks = ridingDays.map((from): BusiestSpan => {
    const week = dates.filter((date) => date >= from && date <= to).slice(0, 7);
    return {
      from,
      to: week.at(-1) ?? from,
      days: week.length,
      rides: sum(week.map(ridesOnDay)),
    };
  });
  const calendar = dates.map((date): CalendarDay => ({
    date,
    rides: hasData(date) ? ridesOn(date) : null,
  }));
  const monthRides = Array.from(
    { length: 12 },
    (_, month) =>
      rides.filter(({ time }) => Number(time.slice(5, 7)) === month + 1).length,
  );
  const busiest = <T extends { readonly rides: number }>(
    items: readonly T[],
  ) => (rides.length === 0 ? null : maxBy(items, (item) => item.rides));

  const mondayOf = (date: LocalDate) => addDays(date, -weekday(date));
  const tripsByWeek = Map.groupBy(trips, ({ time }) => mondayOf(dateOf(time)));
  const ridesByWeek = Map.groupBy(rides, ({ time }) => mondayOf(dateOf(time)));
  const weeks = [...Map.groupBy(covered, mondayOf)].map(([monday, days]) => ({
    monday,
    rides: ridesByWeek.get(monday)?.length ?? 0,
    fare: sum((tripsByWeek.get(monday) ?? []).map(({ fare }) => fare)),
    isWhole: days.length === 7,
  }));
  const asWeek = (week: CalendarWeek | null): CalendarWeek | null =>
    week && { monday: week.monday, rides: week.rides, fare: week.fare };
  const wholeWeeks = weeks.filter((week) => week.isWhole && week.rides > 0);

  const hours = countByHour(rides);
  const byClock = rides
    .map(({ time }) => time)
    .toSorted((a, b) =>
      clock(a) < clock(b) ? -1 : clock(a) > clock(b) ? 1 : 0,
    );
  const longest = (isMatching: (date: LocalDate) => boolean) =>
    maxBy(spans(covered, isMatching), ({ days }) => days);

  const caps = cappedWeeks(summary.allRides, summary.allPeriods).filter(
    ({ reached }) => yearOf(reached) === year,
  );
  const shares = styleShares(rides);

  return {
    year,
    summary,
    to,
    isSoFar,
    missing: spans(dates, (date) => date <= to && !inExports.has(date)),
    days: covered.length,
    calendar,
    monthRides,
    dayStart,
    busiestDay: busiest(
      ridingDays.map((date) => ({ date, rides: ridesOnDay(date) })),
    ),
    busiestWeek: busiest(busiestWeeks),
    busiestMonth: busiest(monthRides.map((rides, month) => ({ month, rides }))),
    ridingStreak: longest((date) => ridesOn(date) > 0),
    restStreak: longest((date) => ridesOn(date) === 0),
    hours,
    topHour: busiest(
      Array.from({ length: 24 }, (_, hour) => ({
        hour,
        rides: sum(hours.map((day) => day[hour] ?? 0)),
      })),
    ),
    lateNightRides: rides.filter(({ time }) => hourOf(time) < DAY_START_HOUR)
      .length,
    earliest: byClock[0] ?? null,
    latest: byClock.at(-1) ?? null,
    style: styleOf(shares, rides.length),
    styleShares: shares,
    cheapestWeek: asWeek(maxBy(wholeWeeks, ({ fare }) => -fare)),
    priciestWeek: asWeek(maxBy(wholeWeeks, ({ fare }) => fare)),
    freeRides: rides.filter(({ fare }) => fare === 0).length,
    bestCap: maxBy(caps, ({ saved }) => saved),
    fastestCap: maxBy(
      caps,
      ({ first, reached }) => -daysBetween(first, reached),
    ),
    usualCapDay: median(
      caps
        .map(
          ({ first, reached }) =>
            daysBetween(dateOf(first), dateOf(reached)) + 1,
        )
        .toSorted((a, b) => a - b),
    ),
    lastYear: compareToLastYear(),
  };

  function compareToLastYear(): YearComparison | null {
    const lastDates = new Map(
      covered.flatMap((date) => {
        const last = `${year - 1}${date.slice(4)}` as LocalDate;
        // There's no February 29 in one of them, which is never in the exports.
        return hasData(last) ? [[date, last] as const] : [];
      }),
    );
    if (lastDates.size === 0) {
      return null;
    }
    const total = (compared: ReadonlySet<LocalDate>) => ({
      fare: sum(
        allTrips
          .filter(({ time }) => compared.has(dateOf(time)))
          .map(({ fare }) => fare),
      ),
      rides: summary.allRides.filter(({ time }) => compared.has(dateOf(time)))
        .length,
    });
    const current = total(new Set(lastDates.keys()));
    const last = total(new Set(lastDates.values()));
    return {
      days: lastDates.size,
      rides: current.rides,
      lastRides: last.rides,
      fare: current.fare,
      lastFare: last.fare,
    };
  }
}
