import { fareRulesOn, isInWeek } from "../core/fares.ts";
import { type Cents, formatDollars } from "../core/money.ts";
import { addDays, type LocalDate, weekday } from "../core/time.ts";

const HEADER =
  "Reference,Transit Account #,Trip Time,Mode,Product Type,Fare Amount ($)";

const FREE_TRIP = "Free Trip – Weekly Fare Cap";

/** `time` is written as is, so it can be in either format. */
export interface TripRow {
  time: string;
  fare: Cents;
  card?: string;
  mode?: string;
  productType?: string;
  reference?: string;
}

/** What `productType` is if it isn't given. */
export function defaultProductType(fare: Cents): string {
  return fare === 0 ? FREE_TRIP : "PAYGO";
}

/** A `.csv` like OMNY's. */
export function csv(rows: readonly TripRow[]): string {
  const lines = rows.map((row) => {
    const { time, fare, card = "CARD-A", mode = "Subway" } = row;
    const reference = row.reference ?? `REF ${card} ${time}`;
    const productType = row.productType ?? defaultProductType(fare);
    const dollars = formatDollars(fare);
    return [reference, card, time, mode, productType, dollars].join(",");
  });
  // An export without trips has a blank line instead.
  return `${[HEADER, ...(lines.length > 0 ? lines : [""])].join("\n")}\n`;
}

export interface ExampleFile {
  readonly name: string;
  readonly text: string;
}

/** The dates in each file. Two overlap, and there's a gap before them. */
const FILES = [
  { name: "example 1.csv", from: "2024-02-12", to: "2025-05-20" },
  { name: "example 2.csv", from: "2025-07-09", to: "2026-06-30" },
  { name: "example 3.csv", from: "2026-06-01", to: "2026-12-05" },
];

/** A week that starts after this has its first ride left out of the cap, as OMNY sometimes does. */
const MISTAKE_AFTER = "2026-05-15";

/** Random numbers from 0 to 1 that are the same every time (Mulberry32). */
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** Made-up trips of someone who commutes most weekdays, with the weekly cap applied. */
function exampleTrips(first: LocalDate, last: LocalDate): TripRow[] {
  const random = seededRandom(1904);
  const chance = (probability: number) => random() < probability;
  const trips: TripRow[] = [];
  let week: { readonly start: LocalDate; spent: Cents } | null = null;
  let hasMistake = false;

  for (let date = first; date <= last; date = addDays(date, 1)) {
    const isWeekend = weekday(date) >= 5;
    const isVacation = date.slice(5, 7) === "08" && Number(date.slice(8)) <= 16;
    const add = (hour: number, trip: Omit<TripRow, "time">) => {
      const minute = Math.floor(random() * 30);
      const second = Math.floor(random() * 60);
      const clock = [hour, minute, second]
        .map((part) => String(part).padStart(2, "0"))
        .join(":");
      trips.push({ card: "EXAMPLE 1234", ...trip, time: `${date} ${clock}` });
    };
    const ride = (hour: number, busChance: number) => {
      const { fare, weeklyCap } = fareRulesOn(date);
      const mode = chance(busChance) ? "Bus" : "Subway";
      if (week === null || !isInWeek(week.start, date)) {
        if (!hasMistake && date > MISTAKE_AFTER) {
          hasMistake = true;
          add(hour, { fare, mode });
          return;
        }
        week = { start: date, spent: 0 };
      }
      const charged = Math.min(fare, (weeklyCap ?? Infinity) - week.spent);
      week.spent += charged;
      add(hour, { fare: charged, mode });
    };

    if (isVacation) {
      continue;
    }
    if (chance(0.01)) {
      add(6, { fare: 850, mode: "Light Rail" });
    }
    if (isWeekend ? chance(0.4) : chance(0.85)) {
      ride(isWeekend ? 11 : 8, 0.15);
      if (chance(0.15)) {
        add(isWeekend ? 12 : 9, {
          fare: 0,
          mode: "Bus",
          productType: "Free Transfer",
        });
      }
      ride(18, 0.1);
    }
    if (chance(isWeekend ? 0.5 : 0.25)) {
      ride(20, 0.2);
      ride(23, 0.05);
    }
  }
  return trips.map((trip, i) => ({ ...trip, reference: `EXAMPLE-${i + 1}` }));
}

/** Exports with made-up trips, to try the website with. They're always the same. */
export function exampleFiles(): ExampleFile[] {
  const first = FILES[0]?.from ?? "";
  const last = FILES.at(-1)?.to ?? "";
  const trips = exampleTrips(first as LocalDate, last as LocalDate);
  return FILES.map(({ name, from, to }) => ({
    name,
    text: csv(
      trips
        .filter(({ time }) => time.slice(0, 10) >= from)
        .filter(({ time }) => time.slice(0, 10) <= to)
        // Newest first, as in OMNY's.
        .toReversed(),
    ),
  }));
}
