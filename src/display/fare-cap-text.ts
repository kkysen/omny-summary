import type { FareCap } from "../core/fare-cap.ts";
import { type Cents, formatDollars } from "../core/money.ts";

/**
 * `--fare-cap` and the website's links both take either form of a cap's text:
 * `$35/7 days at $3.00`, which the links have, or `$3 fare, $35/7 days`, which is what's shown.
 */
const DOLLARS = String.raw`\$(\d{1,5}(?:\.\d\d)?)`;
const CAP = new RegExp(
  `^(?:${DOLLARS} fare, |real fares, )?(?:no cap|${DOLLARS}/(\\d{1,3})(?: days?|(-day pass))( from Monday)?)(?: at ${DOLLARS})?$`,
  "i",
);

export const FARE_CAP_EXAMPLES = [
  "$3 fare, $35/7 days",
  "$123/45 days",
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
  const [, fareFirst, amount, dayCount, pass, monday, fareLast] = match;
  if (fareFirst !== undefined && fareLast !== undefined) {
    return null;
  }
  const cap = parseAmount(amount);
  const fare = parseAmount(fareFirst ?? fareLast);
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
