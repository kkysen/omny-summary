import { expect, test } from "bun:test";

import { changeRides, simulateFareCap } from "../src/core/fare-cap.ts";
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

test("weeks can start on the Monday before the first ride", () => {
  // A Wednesday, the Monday after it, and the Tuesday after that.
  const trips = rides(
    ["2025-03-05 08:00", 290],
    ["2025-03-10 08:00", 290],
    ["2025-03-11 08:00", 290],
  );
  const cap = { days: 7, cap: 400, fare: 290 };
  expect(simulateFareCap(trips, cap).cappedFare).toBe(400);
  expect(simulateFareCap(trips, { ...cap, fromMonday: true })).toMatchObject({
    cappedFare: 290 + 400,
    capsHit: 1,
  });
});

test("a cap can be for each calendar month", () => {
  const trips = rides(
    ["2024-12-31 08:00", 290],
    ["2025-01-01 08:00", 290],
    ["2025-01-31 23:59", 290],
    ["2025-02-01 00:00", 290],
    // The same month of another year.
    ["2026-02-01 08:00", 290],
  );
  const cap = { days: "month", cap: 400, fare: 290 } as const;
  expect(simulateFareCap(trips, cap)).toMatchObject({
    cappedFare: 290 + 400 + 290 + 290,
    capsHit: 1,
  });
  // 30 days from the first ride is different.
  expect(simulateFareCap(trips, { ...cap, days: 30 }).cappedFare).toBe(
    400 + 400 + 290,
  );
  expect(simulateFareCap(trips, { ...cap, isPass: true })).toMatchObject({
    cappedFare: 1600,
    capsHit: 4,
  });
});

test("a pass is paid for once for every card, even if it isn't worth it", () => {
  const trips = rides(
    ["2025-03-01 08:00", 290],
    ["2025-03-02 08:00", 290],
    ["2025-03-20 08:00", 290],
  ).map((ride, i) => ({ ...ride, card: `CARD-${i}` }));
  const pass = { days: 7, cap: 3400, fare: 290, isPass: true };
  expect(simulateFareCap(trips, pass)).toMatchObject({
    uncappedFare: 870,
    cappedFare: 6800,
    capsHit: 2,
    rides: 3,
  });
});

test("without a cap, every ride is its fare", () => {
  const trips = rides(["2025-03-01 08:00", 0], ["2025-03-01 09:00", 0]);
  expect(
    simulateFareCap(trips, { days: 7, cap: null, fare: null }),
  ).toMatchObject({ cappedFare: 580, capsHit: 0, breakEvenRides: null });
});

test.each([
  [3500, 300, 12],
  [3400, 290, 12],
  // 12 rides cost exactly as much as the cap.
  [3300, 275, 13],
])(
  "a cap of %d with a fare of %d is worth it from %d rides",
  (cap, fare, n) => {
    expect(simulateFareCap([], { days: 7, cap, fare }).breakEvenRides).toBe(n);
  },
);

test("rides are added and removed evenly, for each card", () => {
  const one = rides(
    ...Array.from(
      { length: 10 },
      (_, i) => [`2025-03-${10 + i} 08:00`, 290] as const,
    ),
  );
  const all = [...one, ...one.map((ride) => ({ ...ride, card: "CARD-B" }))];
  expect(changeRides(all, 0)).toEqual(all);
  expect(changeRides(all, 50)).toHaveLength(30);
  expect(changeRides(all, -100)).toEqual([]);
  const days = changeRides(one, -50).map(({ time }) => time.slice(8, 10));
  expect(days).toEqual(["10", "12", "14", "16", "18"]);
});
