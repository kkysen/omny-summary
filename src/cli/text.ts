import type { FareCapResult } from "../core/fare-cap.ts";
import { type Cents, divideRounded, formatDollars } from "../core/money.ts";
import {
  type Count,
  futureCardSavings,
  type Summary,
} from "../core/summary.ts";
import type { LocalDate, LocalTime } from "../core/time.ts";
import type {
  WeeklyCapCheck,
  WeeklyCapDifference,
} from "../core/weekly-cap.ts";

function formatDate(date: LocalDate | LocalTime): string {
  const [year, month, day] = date.slice(0, 10).split("-");
  return `${month}/${day}/${year}`;
}

function formatTime(time: LocalTime): string {
  const hour = Number(time.slice(11, 13));
  const hour12 = String(hour % 12 || 12).padStart(2, "0");
  return `${formatDate(time)} ${hour12}:${time.slice(14, 16)} ${hour < 12 ? "AM" : "PM"}`;
}

function formatPercent(part: Cents, total: Cents): string {
  if (total === 0) {
    return "0.00%";
  }
  // The same as dollars and cents, but for hundredths of a percent.
  return `${formatDollars(divideRounded(part * 10000, total)).replace("$", "")}%`;
}

function formatPerRide(fare: Cents, rides: number): string {
  return rides === 0 ? "n/a" : formatDollars(divideRounded(fare, rides));
}

function countTable(title: string, counts: readonly Count<string>[]): string[] {
  const valueWidth = Math.max(...counts.map(({ value }) => value.length));
  const countWidth = Math.max(
    ...counts.map(({ count }) => String(count).length),
  );
  return [
    title,
    ...counts.map(
      ({ value, count }) =>
        `${value.padEnd(valueWidth)}    ${String(count).padStart(countWidth)}`,
    ),
  ];
}

function differenceLines(difference: WeeklyCapDifference): string[] {
  const weekStart = formatDate(difference.weekStart);
  switch (difference.kind) {
    case "uncounted":
      return difference.rides.map(
        ({ time, fare }) =>
          `  ${formatTime(time)}: charged ${formatDollars(fare)}, but not counted toward a cap (the capped week started ${weekStart})`,
      );
    case "different fare": {
      const { ride, expected } = difference;
      return [
        `  ${formatTime(ride.time)}: charged ${formatDollars(ride.fare)}, expected ${formatDollars(expected)} (week of ${weekStart})`,
      ];
    }
  }
}

function weeklyCapCheckLines(check: WeeklyCapCheck): string[] {
  function compare(expected: Cents): string {
    const difference = check.charged - expected;
    const direction = difference >= 0 ? "more" : "less";
    return `expected ${formatDollars(expected)} (charged ${formatDollars(Math.abs(difference))} ${direction})`;
  }

  return [
    `Weekly Cap Check: charged ${formatDollars(check.charged)} for ${check.rides} rides`,
    `  for the same rides: ${compare(check.expected)}`,
    `  without free rides that wouldn't have been free: ${compare(check.expectedWithoutFreeRides)}`,
    ...(check.uncheckedRides > 0
      ? [
          `  not checked: ${check.uncheckedRides} rides whose week may have started before the data`,
        ]
      : []),
    ...check.differences.flatMap(differenceLines),
  ];
}

export function summaryText(summary: Summary): string {
  const { periods, rides, totalFare, rideFare, fareCapSaved } = summary;
  const uncappedFare = totalFare + fareCapSaved;

  const periodLines = periods.flatMap(({ start }, i) => {
    const previous = periods[i - 1];
    return previous
      ? [`  gap: ${formatTime(previous.end)} to ${formatTime(start)} (no data)`]
      : [`first: ${formatTime(start)}`];
  });
  const last = periods.at(-1);
  if (last) {
    periodLines.push(` last: ${formatTime(last.end)}`);
  }

  const modes = summary.modes.map(({ value, count }) => ({
    value: value === "Light Rail" ? "JFK AirTrain" : value,
    count,
  }));

  return joinSections([
    [`${summary.trips.length} trips in ${summary.days} days`],
    periodLines,
    countTable("Mode", [...modes, { value: "NYCT", count: summary.nyctTrips }]),
    countTable("Product Type", summary.productTypes),
    countTable(
      "Fare Amount ($)",
      summary.fares.map(({ value, count }) => ({
        value: formatDollars(value),
        count,
      })),
    ),
    [
      `    Total Fare: ${formatDollars(totalFare)}`,
      `  Weeks Capped: ${summary.weeksCapped}`,
      `Fare Cap Saved: ${formatDollars(fareCapSaved)}, ${formatPercent(fareCapSaved, uncappedFare)}`,
      ` Uncapped Fare: ${formatDollars(uncappedFare)}`,
      ` Fare per Ride: ${formatPerRide(rideFare, rides.length)}`,
    ],
    weeklyCapCheckLines(summary.weeklyCapCheck),
  ]);
}

export function futureCardText(summary: Summary): string {
  const saved = futureCardSavings(summary);
  const combined = saved + summary.fareCapSaved;
  const uncappedFare = summary.totalFare + summary.fareCapSaved;
  return joinSections([
    [
      `Future Card Savings: ${formatDollars(saved)}, ${formatPercent(saved, summary.totalFare)}`,
      `   Combined Savings: ${formatDollars(combined)}, ${formatPercent(combined, uncappedFare)}`,
      `      Fare per Ride: ${formatPerRide(summary.rideFare - saved, summary.rides.length)}`,
    ],
  ]);
}

export function fareCapText(summary: Summary, result: FareCapResult): string {
  const { cap, uncappedFare, cappedFare } = result;
  const saved = uncappedFare - cappedFare;
  const maxCaps = Math.floor(summary.days / cap.days);
  const fares = result.fares.map(formatDollars).join(" then ");
  return (
    `${formatDollars(uncappedFare)} capped to ${formatDollars(cappedFare)}` +
    ` (${formatDollars(saved)} saved, ${formatPercent(saved, uncappedFare)}, ${formatPerRide(cappedFare, summary.rides.length)}/ride)` +
    ` with ${result.capsHit}/${maxCaps} caps` +
    ` using a fare of ${fares} and cap of ${formatDollars(cap.cap).replace(/\.00$/, "")} per ${cap.days} days`
  );
}

/** Each section is its lines, with a blank line after it. */
function joinSections(sections: readonly string[][]): string {
  return sections.map((lines) => `${lines.join("\n")}\n`).join("\n");
}
