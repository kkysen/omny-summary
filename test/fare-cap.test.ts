import { expect, test } from "bun:test";

import { simulateFareCap } from "../src/core/fare-cap.ts";
import { rides } from "./exports.ts";

test("a cap restarts on the first ride after its days", () => {
  const trips = rides(
    ["2025-03-01 08:00", 290],
    ["2025-03-01 09:00", 290],
    ["2025-03-03 08:00", 290],
    ["2025-03-04 08:00", 290],
  );
  expect(
    simulateFareCap(trips, { days: 3, cap: 500, fare: 200 }),
  ).toMatchObject({
    uncappedFare: 800,
    cappedFare: 700,
    capsHit: 1,
    fares: [200],
  });
});

test("without a fare, it uses the one on each date", () => {
  const trips = rides(["2026-01-03 08:00", 290], ["2026-01-04 08:00", 300]);
  expect(
    simulateFareCap(trips, { days: 30, cap: 10000, fare: null }),
  ).toMatchObject({
    uncappedFare: 590,
    cappedFare: 590,
    capsHit: 0,
    fares: [290, 300],
  });
});

test("each card is capped separately", () => {
  const one = rides(["2025-03-01 08:00", 290], ["2025-03-01 09:00", 290]);
  const two = one.map((ride) => ({ ...ride, card: "CARD-B" }));
  const cap = { days: 7, cap: 400, fare: 290 };
  expect(simulateFareCap([...one, ...two], cap)).toMatchObject({
    cappedFare: 800,
    capsHit: 2,
  });
});
