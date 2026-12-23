import type { Trip } from "./export.ts";
import { fareOn } from "./fares.ts";
import { type Cents, divideRounded } from "./money.ts";
import {
  addDays,
  ALL_DATES,
  dateOf,
  type DateRange,
  daysBetween,
  isInRange,
  type LocalDate,
  startOfMonth,
  weekday,
} from "./time.ts";
import { byCard } from "./weekly-cap.ts";

/** A cap or pass that could have been used, to see what it would have cost. */
export interface FareCap {
  /** The most to pay in `days`, or what a pass costs. If `null`, there's no limit. */
  readonly cap: Cents | null;
  /** How long it lasts from the first ride, or `month` for each calendar month. */
  readonly days: number | "month";
  /** If `null`, the fare on each ride's date. */
  readonly fare: Cents | null;
  /**
   * If the days start on the Monday before the first ride, not on the ride itself.
   * It doesn't matter for calendar months.
   */
  readonly fromMonday?: boolean;
  /** If it's paid for in full on the first ride, like an unlimited MetroCard. */
  readonly isPass?: boolean;
}

/** The ones that every summary shows. */
export const COMPARED_CAPS: readonly FareCap[] = [
  { days: 7, cap: 3400, fare: 290 },
  { days: 30, cap: 13200, fare: 290 },
  // The old monthly pass's price, but for each calendar month, with the fare on each ride's date.
  { days: "month", cap: 13200, fare: null },
  { days: 7, cap: 3500, fare: 300 },
];

export interface FareCapPreset {
  readonly name: string;
  readonly cap: FareCap;
}

/** Real choices, now or in the past. */
export const FARE_CAP_PRESETS: readonly FareCapPreset[] = [
  { name: "OMNY since 2026", cap: { days: 7, cap: 3500, fare: 300 } },
  { name: "OMNY from 2023 to 2025", cap: { days: 7, cap: 3400, fare: 290 } },
  {
    name: "OMNY from 2022 to 2023",
    cap: { days: 7, cap: 3300, fare: 275, fromMonday: true },
  },
  { name: "No cap", cap: { days: 7, cap: null, fare: null } },
  {
    name: "Reduced Fare, since 2026",
    cap: { days: 7, cap: 1750, fare: 150 },
  },
  {
    name: "7-day unlimited MetroCard, 2023 to 2025",
    cap: { days: 7, cap: 3400, fare: 290, isPass: true },
  },
  {
    name: "30-day unlimited MetroCard, 2023 to 2025",
    cap: { days: 30, cap: 13200, fare: 290, isPass: true },
  },
  {
    name: "7-day unlimited MetroCard, 2019 to 2023",
    cap: { days: 7, cap: 3300, fare: 275, isPass: true },
  },
  {
    name: "30-day unlimited MetroCard, 2019 to 2023",
    cap: { days: 30, cap: 12700, fare: 275, isPass: true },
  },
];

export interface FareCapResult {
  readonly cap: FareCap;
  readonly rides: number;
  /** The fares used, lowest first. */
  readonly fares: readonly Cents[];
  readonly uncappedFare: Cents;
  readonly cappedFare: Cents;
  /** How many times the cap was reached, or a pass was bought. */
  readonly capsHit: number;
  /**
   * How many rides in its days make it cheaper than paying for each one,
   * with the newest fare used. `null` if there isn't a cap.
   */
  readonly breakEvenRides: number | null;
}

/** The first day of the cap that starts with a ride on `date`. */
function capStart({ days, fromMonday }: FareCap, date: LocalDate): LocalDate {
  if (days === "month") {
    return startOfMonth(date);
  }
  return fromMonday ? addDays(date, -weekday(date)) : date;
}

/** If a cap that started on `start` is over by `date`. */
function isOver({ days }: FareCap, start: LocalDate, date: LocalDate): boolean {
  return days === "month"
    ? startOfMonth(date) !== start
    : daysBetween(start, date) >= days;
}

/**
 * What `rides`, oldest first and without transfers, would have cost with `cap`.
 * Only the ones in `range` are added up, but the ones before it can count toward the same cap.
 */
export function simulateFareCap(
  rides: readonly Trip[],
  cap: FareCap,
  range: DateRange = ALL_DATES,
): FareCapResult {
  const limit = cap.cap ?? Infinity;
  const isPass = cap.isPass === true && cap.cap !== null;
  const fares = new Set<Cents>();
  let count = 0;
  let uncappedFare = 0;
  let cappedFare = 0;
  let capsHit = 0;

  // OMNY caps each card separately, but someone with a pass would use it for every ride.
  for (const cardRides of isPass ? [rides] : byCard(rides)) {
    let first: LocalDate | null = null;
    let spent = 0;
    for (const ride of cardRides) {
      const date = dateOf(ride.time);
      if (first === null || isOver(cap, first, date)) {
        first = capStart(cap, date);
        spent = 0;
      }
      const fare = cap.fare ?? fareOn(date);
      const charged = isPass ? limit - spent : Math.min(fare, limit - spent);
      spent += charged;
      if (!isInRange(range, ride.time)) {
        continue;
      }
      count++;
      fares.add(fare);
      uncappedFare += fare;
      cappedFare += charged;
      if (charged > 0 && spent === limit) {
        capsHit++;
      }
    }
  }

  const sorted = [...fares].sort((a, b) => a - b);
  const newestFare = cap.fare ?? sorted.at(-1);
  return {
    cap,
    rides: count,
    fares: sorted,
    uncappedFare,
    cappedFare,
    capsHit,
    breakEvenRides:
      cap.cap === null || !newestFare
        ? null
        : Math.floor(cap.cap / newestFare) + 1,
  };
}

/**
 * Add or remove rides evenly, to estimate riding `change` percent more or less.
 * Added ones are at the same time as another one, so they're only on days with rides.
 */
export function changeRides(rides: readonly Trip[], change: number): Trip[] {
  const kept = 100 + change;
  const counts = new Map<string, number>();
  return rides.flatMap((ride) => {
    const i = counts.get(ride.card) ?? 0;
    counts.set(ride.card, i + 1);
    const copies =
      divideRounded((i + 1) * kept, 100) - divideRounded(i * kept, 100);
    return Array.from({ length: copies }, () => ride);
  });
}
