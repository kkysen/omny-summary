import { combineTrips, tripPeriod } from "./combine.ts";
import type { Export, Trip } from "./export.ts";
import { type Cents, sum } from "./money.ts";
import type { Summary } from "./summary.ts";
import { later } from "./time.ts";
import { capReachedDates, realFares } from "./weekly-cap.ts";

export interface CardTrips {
  /** Its transit account number, so only show the end of it. */
  readonly card: string;
  readonly trips: number;
}

/** Every card in the exports, with the most trips first. */
export function allCards(exports: readonly Export[]): CardTrips[] {
  return [...Map.groupBy(combineTrips(exports), ({ card }) => card)]
    .map(([card, trips]) => ({ card, trips: trips.length }))
    .sort((a, b) => b.trips - a.trips);
}

/** The exports without the trips on some cards. They still cover the same dates. */
export function withoutCards(
  exports: readonly Export[],
  excluded: ReadonlySet<string>,
): readonly Export[] {
  if (excluded.size === 0) {
    return exports;
  }
  return exports.map((e): Export => {
    // What it covers can depend on its trips, so find that before leaving any out.
    const actual = tripPeriod(e.trips);
    const requested =
      e.requested && actual
        ? {
            start: e.requested.start,
            end: later(e.requested.end, actual.end),
          }
        : (e.requested ?? actual);
    return {
      ...e,
      requested,
      trips: e.trips.filter(({ card }) => !excluded.has(card)),
    };
  });
}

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
