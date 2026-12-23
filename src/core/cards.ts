import type { Trip } from "./export.ts";
import { type Cents, sum } from "./money.ts";
import type { Summary } from "./summary.ts";
import { capReachedDates, realFares } from "./weekly-cap.ts";

export interface CardSummary {
  /** Its transit account number, so only show the end of it. */
  readonly card: string;
  readonly trips: number;
  readonly rides: number;
  /** For every trip. */
  readonly totalFare: Cents;
  readonly weeksCapped: number;
}

export interface Cards {
  /** The ones with the most trips first. */
  readonly cards: readonly CardSummary[];
  /**
   * How much less the same rides would have cost on one card, since each has its own cap.
   * It compares the real caps, not what was charged, so OMNY's mistakes don't matter.
   */
  readonly splitCost: Cents;
}

export function cardsIn(summary: Summary): Cards {
  const { trips, rides, allRides, range } = summary;
  const ridesByCard = Map.groupBy(rides, ({ card }) => card);
  const cards = [...Map.groupBy(trips, ({ card }) => card)]
    .map(([card, cardTrips]): CardSummary => {
      const cardRides = ridesByCard.get(card) ?? [];
      return {
        card,
        trips: cardTrips.length,
        rides: cardRides.length,
        totalFare: sum(cardTrips.map(({ fare }) => fare)),
        weeksCapped: capReachedDates(cardRides).length,
      };
    })
    .sort((a, b) => b.trips - a.trips);
  const onOneCard = allRides.map((ride): Trip => ({ ...ride, card: "" }));
  return {
    cards,
    splitCost:
      cards.length < 2
        ? 0
        : realFares(allRides, range).fare - realFares(onOneCard, range).fare,
  };
}
