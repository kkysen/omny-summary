import type { Trip } from "./export.ts";
import {
  addDays,
  dateOf,
  type LocalDate,
  type LocalTime,
  weekday,
} from "./time.ts";

export function hourOf(time: LocalTime): number {
  return Number(time.slice(11, 13));
}

/** The day that `time` is in, where a day starts at the hour `dayStart`, so before that is the day before. */
export function dayOf(time: LocalTime, dayStart: number): LocalDate {
  const date = dateOf(time);
  return hourOf(time) < dayStart ? addDays(date, -1) : date;
}

/** How many of `trips` are in each hour of each weekday, starting with Monday. */
export function countByHour(trips: readonly Trip[]): number[][] {
  const counts = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
  for (const { time } of trips) {
    const day = counts[weekday(dateOf(time))];
    const hour = hourOf(time);
    if (day) {
      day[hour] = (day[hour] ?? 0) + 1;
    }
  }
  return counts;
}
