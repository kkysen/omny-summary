import { expect, test } from "bun:test";

import {
  COMPARED_CAPS,
  FARE_CAP_PRESETS,
  type FareCap,
} from "../src/core/fare-cap.ts";
import type { LocalDate } from "../src/core/time.ts";
import {
  FARE_CAP_EXAMPLES,
  fareCapDescription,
  fareCapText,
  parseFareCap,
} from "../src/display/fare-cap-text.ts";
import { formatAddress, parseAddress } from "../src/web/address.ts";

const OTHERS: readonly FareCap[] = [
  { days: 1, cap: 1050, fare: null },
  { days: 14, cap: 6000, fare: 295, fromMonday: true, isPass: true },
  { days: 7, cap: null, fare: 300 },
  { days: "month", cap: 13500, fare: 300 },
  { days: "month", cap: 13200, fare: null, isPass: true },
];

test("a cap's text can be read again", () => {
  const caps = [...FARE_CAP_PRESETS.map(({ cap }) => cap), ...OTHERS];
  for (const cap of caps) {
    expect(parseFareCap(fareCapText(cap))).toEqual(cap);
    // A pass is shown without the fare.
    expect(parseFareCap(fareCapDescription(cap))).toEqual(
      cap.isPass ? { ...cap, fare: null } : cap,
    );
  }
  expect(OTHERS.map(fareCapText)).toEqual([
    "$10.50/1 day",
    "$60/14-day pass from Monday at $2.95",
    "no cap at $3.00",
    "$135/month at $3.00",
    "$132/month pass",
  ]);
  expect(OTHERS.map(fareCapDescription)).toEqual([
    "Real fares, $10.50/1 day",
    "$60/14-day pass from Monday",
    "$3 fare, no cap",
    "$3 fare, $135/month",
    "$132/month pass",
  ]);
  for (const example of FARE_CAP_EXAMPLES) {
    expect(parseFareCap(example)).not.toBeNull();
  }
});

test.each([
  "",
  "$5",
  "$0/7 days",
  "$5/0 days",
  "$5/7",
  "$0/month",
  "$5/2 month",
  "$5/month from Monday",
  "5/7 days",
  "$5/7 days at 3",
  "$5/7 days at $0.00",
  "$5.5/7 days",
  "$0 fare, $5/7 days",
  "$3 fare, $5/7 days at $3.00",
])("not a cap: %j", (text) => {
  expect(parseFareCap(text)).toBeNull();
});

test("the address only has what isn't the default", () => {
  expect(formatAddress(parseAddress(""))).toBe("");
  expect(parseAddress("").caps).toEqual(COMPARED_CAPS);
  for (const caps of [COMPARED_CAPS, OTHERS, []]) {
    for (const rideChange of [0, -50, 100]) {
      for (const page of ["summary", "wrapped"] as const) {
        const address = {
          page,
          range: { from: "2025-01-31" as LocalDate, to: null },
          year: 2025,
          dayStart: 4,
          weekStart: 6,
          caps,
          rideChange,
        };
        expect(parseAddress(`#${formatAddress(address)}`)).toEqual(address);
      }
    }
  }
});

test("weeks can be the ones that OMNY counted", () => {
  // They're the default, but links from before that have them.
  expect(parseAddress("").weekStart).toBe("cap");
  expect(parseAddress("#week=omny")).toEqual(parseAddress(""));
  const monday = { ...parseAddress(""), weekStart: 0 };
  expect(formatAddress(monday)).toBe("week=monday");
  expect(parseAddress("#week=monday")).toEqual(monday);
});

test("wrong parts of an address are left out", () => {
  expect(
    parseAddress(
      "#page=x&year=1&day=24&week=x&cap=oops&cap=no+cap&rides=1e9&from=0002-01-01&to=2025-02-30",
    ),
  ).toEqual({
    page: "summary",
    range: { from: null, to: null },
    year: null,
    dayStart: 0,
    weekStart: "cap",
    caps: [{ days: 7, cap: null, fare: null }],
    rideChange: 0,
  });
});
