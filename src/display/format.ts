import { type Cents, divideRounded, formatDollars } from "../core/money.ts";
import { dateOf, type LocalDate, type LocalTime } from "../core/time.ts";

export const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

export function formatDate(date: LocalDate): string {
  const [year, month, day] = date.split("-");
  return `${MONTHS[Number(month) - 1]} ${day}, ${year}`;
}

/** Always as wide, so a column of them lines up. */
export function formatTime(time: LocalTime): string {
  const hour = Number(time.slice(11, 13));
  const hour12 = String(hour % 12 || 12).padStart(2);
  return `${formatDate(dateOf(time))} ${hour12}:${time.slice(14, 16)} ${hour < 12 ? "AM" : "PM"}`;
}

/** For a sentence, where nothing has to line up. */
export function formatTimeInText(time: LocalTime): string {
  return formatTime(time).replace("  ", " ");
}

export function formatCount(count: number): string {
  return count.toLocaleString("en-US");
}

/** With commas, unlike `formatDollars`. */
export function formatMoney(amount: Cents): string {
  return formatDollars(amount).replace(/\d+/, (dollars) =>
    formatCount(Number(dollars)),
  );
}

export function formatPercent(part: number, total: number): string {
  const tenths = total === 0 ? 0 : divideRounded(part * 1000, total);
  return `${(tenths / 10).toFixed(1)}%`;
}

export function formatPerRide(fare: Cents, rides: number): string {
  return rides === 0 ? "n/a" : formatMoney(divideRounded(fare, rides));
}

/** One amount, or the lowest and highest of several. */
export function formatFares(fares: readonly Cents[]): string {
  if (fares.length === 0) {
    return "";
  }
  const lowest = formatMoney(Math.min(...fares));
  const highest = formatMoney(Math.max(...fares));
  return lowest === highest ? lowest : `${lowest}–${highest}`;
}

/** With one decimal. */
export function formatRatio(part: number, total: number): string {
  return total === 0
    ? "n/a"
    : (divideRounded(part * 10, total) / 10).toFixed(1);
}

export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** `12 AM` to `11 PM`. */
export function formatHour(hour: number): string {
  return `${hour % 12 || 12} ${hour < 12 ? "AM" : "PM"}`;
}

/** For when days don't start at midnight. */
export function dayStartNote(dayStart: number): string {
  return `A day starts at ${formatHour(dayStart)}, so earlier rides are in the day before.`;
}

export const WEEKDAY_NAMES = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];

/** For a column of cards. */
export function cardEnd(card: string): string {
  return `…${card.slice(-4)}`;
}

/** Without the whole number, since what's shown can end up in a screenshot. */
export function cardName(card: string): string {
  return `Card ending in ${card.slice(-4)}`;
}

/** OMNY calls some modes something else. */
export function modeName(mode: string): string {
  switch (mode) {
    case "Light Rail":
      return "JFK AirTrain";
    case "UNKNOWN":
      return "Unknown";
    default:
      return mode;
  }
}

const SMALL_WORDS: ReadonlySet<string> = new Set([
  "a",
  "and",
  "by",
  "in",
  "of",
  "per",
  "the",
  "with",
]);

/** `Rides by week` as `Rides by Week`, for the title of an image. */
export function titleCase(text: string): string {
  return text
    .split(" ")
    .map((word, i) =>
      i > 0 && SMALL_WORDS.has(word)
        ? word
        : word.slice(0, 1).toUpperCase() + word.slice(1),
    )
    .join(" ");
}
