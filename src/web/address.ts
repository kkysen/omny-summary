import { COMPARED_CAPS, type FareCap } from "../core/fare-cap.ts";
import {
  ALL_DATES,
  type DateRange,
  type LocalDate,
  parseLocalDate,
} from "../core/time.ts";
import type { WeekStart } from "../core/trends.ts";
import { fareCapText, parseFareCap } from "../display/fare-cap-text.ts";
import { WEEKDAY_NAMES } from "../display/format.ts";

export type Page = "summary" | "wrapped";

/**
 * The choices kept in the page's address, so they can be shared.
 * Never put anything from the user's files in here.
 */
export interface Address {
  readonly page: Page;
  /** The dates that the summary counts. */
  readonly range: DateRange;
  /** The year on the Wrapped page, or `null` for the default. */
  readonly year: number | null;
  /** The hour that a day starts at, for the busiest one and the graphs of each day. */
  readonly dayStart: number;
  /** The day that weeks start on in the graphs. */
  readonly weekStart: WeekStart;
  readonly caps: readonly FareCap[];
  /** How many more rides to estimate, in percent. */
  readonly rideChange: number;
}

export type ChangeAddress = (change: Partial<Address>) => void;

export const MIN_RIDE_CHANGE = -90;
export const MAX_RIDE_CHANGE = 100;
/** More would only make the page slow. */
const MAX_CAPS = 20;

/** What the address has for the weeks that OMNY counted for the cap. */
const OMNY_WEEKS = "omny";

const DEFAULT: Address = {
  page: "summary",
  range: ALL_DATES,
  year: null,
  dayStart: 0,
  weekStart: "cap",
  caps: COMPARED_CAPS,
  rideChange: 0,
};

function capTexts(caps: readonly FareCap[]): string[] {
  return caps.map(fareCapText);
}

/** What's after the `#`, which browsers don't send to the server. Only has what isn't the default. */
export function formatAddress({
  page,
  range,
  year,
  dayStart,
  weekStart,
  caps,
  rideChange,
}: Address): string {
  const params = new URLSearchParams();
  if (page !== DEFAULT.page) {
    params.set("page", page);
  }
  if (range.from !== null) {
    params.set("from", range.from);
  }
  if (range.to !== null) {
    params.set("to", range.to);
  }
  if (year !== DEFAULT.year) {
    params.set("year", String(year));
  }
  if (dayStart !== DEFAULT.dayStart) {
    params.set("day", String(dayStart));
  }
  if (weekStart !== DEFAULT.weekStart) {
    params.set(
      "week",
      weekStart === "cap"
        ? OMNY_WEEKS
        : (WEEKDAY_NAMES[weekStart] ?? "").toLowerCase(),
    );
  }
  const texts = capTexts(caps);
  if (texts.join() !== capTexts(DEFAULT.caps).join()) {
    for (const text of texts.length === 0 ? ["none"] : texts) {
      params.append("cap", text);
    }
  }
  if (rideChange !== DEFAULT.rideChange) {
    params.set("rides", String(rideChange));
  }
  return params.toString();
}

/** A date that could have trips, not one that's still being typed, like year 2. */
export function parseRangeDate(text: string): LocalDate | null {
  return /^20\d\d-/.test(text) ? parseLocalDate(text) : null;
}

function parseWeekStart(text: string | null): WeekStart {
  if (text === OMNY_WEEKS) {
    return "cap";
  }
  const day = WEEKDAY_NAMES.findIndex((name) => name.toLowerCase() === text);
  return day === -1 ? DEFAULT.weekStart : day;
}

/** Anything that isn't right is left out, since people can change links by hand. */
export function parseAddress(hash: string): Address {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const rideChange = Number(params.get("rides") ?? DEFAULT.rideChange);
  const isValid =
    Number.isInteger(rideChange) &&
    rideChange >= MIN_RIDE_CHANGE &&
    rideChange <= MAX_RIDE_CHANGE;
  const year = params.get("year") ?? "";
  const dayStart = params.get("day") ?? "";
  return {
    page: params.get("page") === "wrapped" ? "wrapped" : "summary",
    range: {
      from: parseRangeDate(params.get("from") ?? ""),
      to: parseRangeDate(params.get("to") ?? ""),
    },
    year: /^20\d\d$/.test(year) ? Number(year) : DEFAULT.year,
    dayStart: /^(1?\d|2[0-3])$/.test(dayStart)
      ? Number(dayStart)
      : DEFAULT.dayStart,
    weekStart: parseWeekStart(params.get("week")),
    caps: params.has("cap")
      ? params
          .getAll("cap")
          .flatMap((text) => parseFareCap(text) ?? [])
          .slice(0, MAX_CAPS)
      : DEFAULT.caps,
    rideChange: isValid ? rideChange : DEFAULT.rideChange,
  };
}
