import { dateOf } from "../core/time.ts";
import type { CapWeek } from "../core/weekly-cap.ts";
import { formatDate } from "./format.ts";

export const CAP_WEEKS_NOTE =
  "Each card has its own weeks for the cap. Since August 2023, one lasts 7 days from its first ride. These have only subway and bus rides, without transfers.";

/** For graphs, which can only show one card's weeks at a time. */
export const CAP_CALENDAR_NOTE =
  "These are the weeks that OMNY counted for the cap, whether or not you reached it. Where your cards' weeks overlap, they're from the card with the most taps then, but still count every card's rides. Days between those weeks have their own columns, which can be for fewer than 7 days.";

/** When the cap was reached, if it was. */
export function reachedText({ reached, countedFrom }: CapWeek): string {
  if (countedFrom !== null) {
    return "not counted";
  }
  return reached === null ? "–" : formatDate(dateOf(reached));
}
