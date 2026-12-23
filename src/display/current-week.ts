import type { Summary } from "../core/summary.ts";
import type { LocalDate } from "../core/time.ts";
import type { CurrentWeek } from "../core/weekly-cap.ts";
import { formatCount, formatTimeInText } from "./format.ts";

export function untilFreeText({ ridesUntilFree }: CurrentWeek): string {
  return ridesUntilFree === 0
    ? "free now"
    : `${formatCount(ridesUntilFree)} ${ridesUntilFree === 1 ? "ride" : "rides"}`;
}

/** When this week's cap is from, since the exports can be old. */
export function currentWeekNote(
  { currentWeeks, asOf, range }: Summary,
  today: LocalDate,
): string {
  const time = formatTimeInText(asOf);
  if (currentWeeks.length === 0) {
    return `As of ${time}, no week was in progress. The next ride starts one.`;
  }
  if (range.to !== null) {
    return `As of ${time}.`;
  }
  const isOver = currentWeeks.every(({ end }) => end < today);
  return `As of ${time}, when your newest export ends.${isOver ? " That week is over now, so get a newer one to see this week." : ""}`;
}
