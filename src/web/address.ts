import { COMPARED_CAPS, type FareCap } from "../core/fare-cap.ts";
import { fareCapText, parseFareCap } from "../display/fare-cap-text.ts";
import { WEEKDAY_NAMES } from "../display/format.ts";

export type Page = "summary" | "wrapped";

/**
 * The choices kept in the page's address, so they can be shared.
 * Never put anything from the user's files in here.
 */
export interface Address {
  readonly page: Page;
  /** The year on the Wrapped page, or `null` for the default. */
  readonly year: number | null;
  /** The hour that a day starts at for the busiest one. */
  readonly dayStart: number;
  /** The day that weeks start on in the graphs, where 0 is Monday. */
  readonly weekStart: number;
  readonly caps: readonly FareCap[];
  /** How many more rides to estimate, in percent. */
  readonly rideChange: number;
}

export type ChangeAddress = (change: Partial<Address>) => void;

export const MIN_RIDE_CHANGE = -90;
export const MAX_RIDE_CHANGE = 100;
/** More would only make the page slow. */
const MAX_CAPS = 20;

const DEFAULT: Address = {
  page: "summary",
  year: null,
  dayStart: 0,
  weekStart: 0,
  caps: COMPARED_CAPS,
  rideChange: 0,
};

function capTexts(caps: readonly FareCap[]): string[] {
  return caps.map(fareCapText);
}

/** What's after the `#`, which browsers don't send to the server. Only has what isn't the default. */
export function formatAddress({
  page,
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
  if (year !== DEFAULT.year) {
    params.set("year", String(year));
  }
  if (dayStart !== DEFAULT.dayStart) {
    params.set("day", String(dayStart));
  }
  if (weekStart !== DEFAULT.weekStart) {
    params.set("week", (WEEKDAY_NAMES[weekStart] ?? "").toLowerCase());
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
  const weekStart = WEEKDAY_NAMES.findIndex(
    (name) => name.toLowerCase() === params.get("week"),
  );
  return {
    page: params.get("page") === "wrapped" ? "wrapped" : "summary",
    year: /^20\d\d$/.test(year) ? Number(year) : DEFAULT.year,
    dayStart: /^(1?\d|2[0-3])$/.test(dayStart)
      ? Number(dayStart)
      : DEFAULT.dayStart,
    weekStart: weekStart === -1 ? DEFAULT.weekStart : weekStart,
    caps: params.has("cap")
      ? params
          .getAll("cap")
          .flatMap((text) => parseFareCap(text) ?? [])
          .slice(0, MAX_CAPS)
      : DEFAULT.caps,
    rideChange: isValid ? rideChange : DEFAULT.rideChange,
  };
}
