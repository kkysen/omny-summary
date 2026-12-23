import type { Trip } from "../core/export.ts";
import type { WeeklyCapDifference } from "../core/weekly-cap.ts";
import { formatDate, formatMoney, formatTimeInText } from "./format.ts";

function rideText({ time, fare, reference }: Trip): string {
  return `${formatTimeInText(time)}, charged ${formatMoney(fare)}, reference ${reference}`;
}

/**
 * A message to OMNY about the rides that cost more than they should have,
 * or `null` if there aren't any. It leaves out the ones that cost less.
 */
export function oddChargesMessage(
  differences: readonly WeeklyCapDifference[],
): string | null {
  const lines = differences.flatMap((difference) => {
    const week = formatDate(difference.weekStart);
    switch (difference.kind) {
      case "uncounted":
        return difference.rides.map(
          (ride) =>
            `- ${rideText(ride)}: not counted toward the capped week that you started later, on ${week}`,
        );
      case "different fare": {
        const { ride, expected } = difference;
        return ride.fare > expected
          ? [
              `- ${rideText(ride)}: should have been ${formatMoney(expected)}, for the week that started on ${week}`,
            ]
          : [];
      }
    }
  });
  return lines.length === 0
    ? null
    : [
        "Hello,",
        "",
        "I think these rides weren't charged correctly under the 7-day fare cap, where a week starts with the first ride after the last week ends:",
        "",
        ...lines,
        "",
        "Could you please check them, and refund any overcharges?",
        "",
      ].join("\n");
}
