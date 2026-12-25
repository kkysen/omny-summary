import type { FareCap } from "../core/fare-cap.ts";
import { type Cents, formatDollars } from "../core/money.ts";
import { formatCount } from "./format.ts";

/**
 * `--fare-cap` and the website's links both take either form of a cap's text:
 * `$35/7 days at $3.00`, which the links have, or `$3 fare, $35/7 days`, which is what's shown.
 */
const DOLLARS = String.raw`\$(\d{1,5}(?:\.\d\d)?)`;
const CAP = new RegExp(
  `^(?:${DOLLARS} fare, |real fares, )?(?:no cap|${DOLLARS}/(?:(month)( pass)?|(\\d{1,3})(?: days?|(-day pass))( from Monday)?))(?: at ${DOLLARS})?$`,
  "i",
);

export const FARE_CAP_EXAMPLES = [
  "$3 fare, $35/7 days",
  "$123/45 days",
  "$135/month",
  "$2.75 fare, $33/7 days from Monday",
  "$132/30-day pass",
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
  const [
    ,
    fareFirst,
    amount,
    month,
    monthPass,
    dayCount,
    dayPass,
    monday,
    fareLast,
  ] = match;
  if (fareFirst !== undefined && fareLast !== undefined) {
    return null;
  }
  const cap = parseAmount(amount);
  const fare = parseAmount(fareFirst ?? fareLast);
  const days = month === undefined ? Number(dayCount ?? 7) : "month";
  const pass = monthPass ?? dayPass;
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

/** For when some rides have half fares. */
export const HALF_FARE_NOTE =
  "Your rides with Fair Fares or Reduced Fare pay half of each fare and cap here, unless it's already a half fare.";

function amountText(amount: Cents): string {
  return formatDollars(amount).replace(/\.00$/, "");
}

function dayCountText(days: number): string {
  return `${formatCount(days)} ${days === 1 ? "day" : "days"}`;
}

/** How long a cap lasts, for a sentence, like `7 days`. */
export function fareCapLength({ days }: FareCap): string {
  return days === "month" ? "a calendar month" : dayCountText(days);
}

/** Without the fare, for when that's next to it. */
export function fareCapName({ cap, days, fromMonday, isPass }: FareCap) {
  if (cap === null) {
    return "no cap";
  }
  if (days === "month") {
    return `${amountText(cap)}/month${isPass ? " pass" : ""}`;
  }
  const length = isPass ? `${days}-day pass` : dayCountText(days);
  return `${amountText(cap)}/${length}${fromMonday ? " from Monday" : ""}`;
}

export function fareCapText(cap: FareCap): string {
  const fare = cap.fare === null ? "" : ` at ${formatDollars(cap.fare)}`;
  return `${fareCapName(cap)}${fare}`;
}

/** With the fare first, like `$3 fare, $35/7 days`. */
export function fareCapDescription(cap: FareCap): string {
  // A pass costs the same whatever the fare is.
  if (cap.isPass) {
    return fareCapName(cap);
  }
  const fare =
    cap.fare === null ? "Real fares" : `${amountText(cap.fare)} fare`;
  return `${fare}, ${fareCapName(cap)}`;
}
