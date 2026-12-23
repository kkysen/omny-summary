import type { Cents } from "../core/money.ts";
import { formatMoney } from "./format.ts";

/** What using several cards cost, from `Cards.splitCost`. */
export function splitCostText(cost: Cents): string {
  const reason = "since each card has its own weekly cap";
  // Weeks can start on different days with one card, which sometimes works out worse.
  return cost > 0
    ? `With every ride on one card, you'd have paid ${formatMoney(cost)} less, ${reason}.`
    : `Using more than one card didn't cost you any more, even though each one has its own weekly cap.`;
}
