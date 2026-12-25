import { formatCount } from "./format.ts";

/** Which rides had half fares, and what the savings are compared to. */
export function halfFareText(rides: number): string {
  return `${formatCount(rides)} ${rides === 1 ? "ride" : "rides"} had Fair Fares or Reduced Fare, going by what you were charged. The savings are compared to full fares with the full weekly cap.`;
}
