import { expect, test } from "bun:test";

import { allCards, cardsIn, withoutCards } from "../src/core/cards.ts";
import { summarize } from "../src/core/summary.ts";
import { omnyZip, readCsv, readOne } from "./exports.ts";

test("cards can be left out, and what's covered stays the same", async () => {
  const exports = [
    await readCsv([
      { time: "2025-01-01 08:00:00", fare: 290 },
      { time: "2025-01-31 08:00:00", fare: 290, card: "CARD-B" },
      { time: "2025-01-20 08:00:00", fare: 290, card: "CARD-B" },
      { time: "2025-01-10 08:00:00", fare: 290, card: "CARD-B" },
    ]),
    // This has none of the first card's trips.
    await readOne(
      omnyZip({
        from: "2025-03-01",
        to: "2025-01-31",
        rows: [{ time: "2025-02-10 08:00:00", fare: 290, card: "CARD-B" }],
      }),
    ),
    await readOne(
      omnyZip({
        from: "2025-04-01",
        to: "2025-03-01",
        rows: [{ time: "2025-03-20 08:00:00", fare: 290 }],
      }),
    ),
  ];
  expect(allCards(exports)).toEqual([
    { card: "CARD-B", trips: 4 },
    { card: "CARD-A", trips: 2 },
  ]);
  expect(withoutCards(exports, new Set())).toBe(exports);

  const summary = summarize(withoutCards(exports, new Set(["CARD-B"])));
  expect(summary.trips).toHaveLength(2);
  expect(cardsIn(summary).cards.map(({ card }) => card)).toEqual(["CARD-A"]);
  expect(summary.periods).toEqual([
    { start: "2025-01-01 08:00:00", end: "2025-03-20 08:00:00" },
  ] as never);
});
