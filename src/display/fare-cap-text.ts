import type { FareCap } from "../core/fare-cap.ts";
import { type Cents, formatDollars } from "../core/money.ts";

/**
 * A cap's text is what `--fare-cap` takes, what the tables show, and what's in the website's links,
 * so what one shows works in the others.
 */
const DOLLARS = String.raw`\$(\d{1,5}(?:\.\d\d)?)`;
const CAP = new RegExp(
  `^(?:no cap|${DOLLARS}/(\\d{1,3})(?: days?|(-day pass))( from Monday)?)(?: at ${DOLLARS})?$`,
);

export const FARE_CAP_EXAMPLES = [
  "$123/45 days",
  "$33/7 days from Monday at $2.75",
  "$132/30-day pass at $2.90",
  "no cap",
];

function parseAmount(text: string | undefined): Cents | null {
  return text === undefined ? null : Math.round(Number(text) * 100);
}

export function parseFareCap(text: string): FareCap | null {
  const match = CAP.exec(text);
  if (!match) {
    return null;
  }
  const [, amount, dayCount, pass, monday, perRide] = match;
  const cap = parseAmount(amount);
  const fare = parseAmount(perRide);
  const days = Number(dayCount ?? 7);
  if (cap === 0 || fare === 0 || days === 0) {
    return null;
  }
  return {
    cap,
    days,
    fare,
    ...(monday === undefined ? {} : { fromMonday: true }),
    ...(pass === undefined ? {} : { isPass: true }),
  };
}

export const PASS_NOTE =
  "A pass is one for all of your cards, bought again on the first ride after the last one ends, even if it isn't worth it.";

function amountText(amount: Cents): string {
  return formatDollars(amount).replace(/\.00$/, "");
}

/** Without the fare, for when that's next to it. */
export function fareCapName({ cap, days, fromMonday, isPass }: FareCap) {
  if (cap === null) {
    return "no cap";
  }
  const length = isPass
    ? `${days}-day pass`
    : `${days} ${days === 1 ? "day" : "days"}`;
  return `${amountText(cap)}/${length}${fromMonday ? " from Monday" : ""}`;
}

export function fareCapText(cap: FareCap): string {
  const fare = cap.fare === null ? "" : ` at ${formatDollars(cap.fare)}`;
  return `${fareCapName(cap)}${fare}`;
}
