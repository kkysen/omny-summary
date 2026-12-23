import { dateOf } from "../core/time.ts";
import type { CapWeek } from "../core/weekly-cap.ts";
import { formatDate } from "./format.ts";

export const CAP_WEEKS_NOTE =
  "Each card has its own weeks for the cap. Since August 2023, one lasts 7 days from its first ride. These have only subway and bus rides, without transfers.";

/** When the cap was reached, if it was. */
export function reachedText({ reached, countedFrom }: CapWeek): string {
  if (countedFrom !== null) {
    return "not counted";
  }
  return reached === null ? "–" : formatDate(dateOf(reached));
}
