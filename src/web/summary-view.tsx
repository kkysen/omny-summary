import type { ComponentChildren } from "preact";
import { useMemo } from "preact/hooks";

import {
  COMPARED_CAPS,
  type FareCapResult,
  simulateFareCap,
} from "../core/fare-cap.ts";
import { fareOn } from "../core/fares.ts";
import type { Cents } from "../core/money.ts";
import type { Count, Summary } from "../core/summary.ts";
import { dateOf } from "../core/time.ts";
import type { WeeklyCapDifference } from "../core/weekly-cap.ts";
import {
  formatCount,
  formatDate,
  formatFares,
  formatMoney,
  formatPercent,
  formatPerRide,
  formatTime,
  modeName,
} from "../display/format.ts";
import { type Column, type Row, Table } from "./table.tsx";
import { TrendsSection } from "./trends-section.tsx";

const LABEL: Column = {};
const NUMBER: Column = { align: "right" };

interface SectionProps {
  readonly summary: Summary;
}

function Tile({
  name,
  value,
  children,
}: {
  readonly name: string;
  readonly value: string;
  readonly children: ComponentChildren;
}) {
  return (
    <div class="tile">
      <dt>{name}</dt>
      <dd>
        <strong>{value}</strong>
        <span>{children}</span>
      </dd>
    </div>
  );
}

function Overview({ summary }: SectionProps) {
  const { periods, trips, nyctTrips, rides, days } = summary;
  const { totalFare, rideFare, fareCapSaved, weeksCapped } = summary;
  const [first] = periods;
  const last = periods.at(-1);
  const gaps = periods.slice(1).map(({ start }, i): Row => {
    const previous = periods[i];
    return {
      cells: [
        "No data",
        `${previous ? formatTime(previous.end) : ""} to ${formatTime(start)}`,
      ],
    };
  });
  return (
    <section>
      <h2>Overview</h2>
      <dl class="tiles">
        <Tile name="Rides" value={formatCount(rides.length)}>
          in {formatCount(days)} {days === 1 ? "day" : "days"}
        </Tile>
        <Tile name="Paid" value={formatMoney(totalFare)}>
          for all {formatCount(trips.length)} trips
        </Tile>
        <Tile name="Per ride" value={formatPerRide(rideFare, rides.length)}>
          on the subway and buses
        </Tile>
        <Tile name="Saved by the weekly cap" value={formatMoney(fareCapSaved)}>
          in {formatCount(weeksCapped)} capped{" "}
          {weeksCapped === 1 ? "week" : "weeks"}
        </Tile>
      </dl>
      <div class="tables">
        <Table
          label="Dates"
          columns={[LABEL, LABEL]}
          rows={[
            { cells: ["From", first ? formatTime(first.start) : ""] },
            ...gaps,
            { cells: ["To", last ? formatTime(last.end) : ""] },
          ]}
        />
        <Table
          label="Trips"
          columns={[LABEL, NUMBER]}
          rows={[
            { cells: ["Trips", formatCount(trips.length)] },
            { cells: ["On the subway and buses", formatCount(nyctTrips)] },
            { cells: ["Without transfers", formatCount(rides.length)] },
          ]}
        />
      </div>
    </section>
  );
}

function CountTable<T>({
  header,
  counts,
  format,
}: {
  readonly header: string;
  readonly counts: readonly Count<T>[];
  readonly format: (value: T) => string;
}) {
  const total = counts.reduce((sum, { count }) => sum + count, 0);
  return (
    <Table
      label={header}
      columns={[
        { header },
        { header: "Trips", align: "right" },
        { header: "Share", align: "right" },
      ]}
      rows={counts.map(({ value, count }) => ({
        cells: [format(value), formatCount(count), formatPercent(count, total)],
        bar: count,
      }))}
    />
  );
}

function Rides({ summary }: SectionProps) {
  return (
    <section>
      <h2>Rides</h2>
      <div class="tables">
        <CountTable header="Mode" counts={summary.modes} format={modeName} />
        <CountTable
          header="Product type"
          counts={summary.productTypes}
          format={String}
        />
        <CountTable header="Fare" counts={summary.fares} format={formatMoney} />
      </div>
    </section>
  );
}

function Money({ summary }: SectionProps) {
  const { totalFare, rideFare, fareCapSaved } = summary;
  const uncappedFare = totalFare + fareCapSaved;
  return (
    <section>
      <h2>Money</h2>
      <Table
        label="Money"
        columns={[LABEL, NUMBER, NUMBER]}
        rows={[
          {
            cells: [
              "Paid",
              <strong>{formatMoney(totalFare)}</strong>,
              formatPercent(totalFare, uncappedFare),
            ],
            bar: totalFare,
          },
          {
            cells: [
              "Saved by the weekly cap",
              <span class="good">{formatMoney(fareCapSaved)}</span>,
              formatPercent(fareCapSaved, uncappedFare),
            ],
            bar: fareCapSaved,
          },
          { cells: ["Without the cap", formatMoney(uncappedFare), ""] },
          {
            cells: [
              "Per subway or bus ride",
              formatPerRide(rideFare, summary.rides.length),
              "",
            ],
          },
        ]}
      />
    </section>
  );
}

function differenceRows(difference: WeeklyCapDifference): Row[] {
  const weekStart = formatDate(difference.weekStart);
  switch (difference.kind) {
    case "uncounted":
      return difference.rides.map(({ time, fare }) => ({
        cells: [formatTime(time), formatMoney(fare), "not counted", weekStart],
      }));
    case "different fare": {
      const { ride, expected } = difference;
      return [
        {
          cells: [
            formatTime(ride.time),
            <span class={ride.fare > expected ? "bad" : "good"}>
              {formatMoney(ride.fare)}
            </span>,
            formatMoney(expected),
            weekStart,
          ],
        },
      ];
    }
  }
}

function Compared({ difference }: { readonly difference: Cents }) {
  const amount = formatMoney(Math.abs(difference));
  if (difference === 0) {
    return <>the same</>;
  }
  return difference > 0 ? (
    <span class="bad">charged {amount} more</span>
  ) : (
    <span class="good">charged {amount} less</span>
  );
}

function WeeklyCap({ summary }: SectionProps) {
  const check = summary.weeklyCapCheck;
  const { charged, expected, expectedWithoutFreeRides, differences } = check;
  const hasFewerRides = expectedWithoutFreeRides !== expected;
  return (
    <section>
      <h2>Weekly cap</h2>
      <Table
        label="Weekly cap"
        columns={[LABEL, NUMBER, LABEL]}
        rows={[
          { cells: ["Weeks capped", formatCount(summary.weeksCapped), ""] },
          { cells: ["Rides checked", formatCount(check.rides), ""] },
          ...(check.uncheckedRides > 0
            ? [
                {
                  cells: [
                    "Rides not checked",
                    formatCount(check.uncheckedRides),
                    "their week may have started before the data",
                  ],
                },
              ]
            : []),
          { cells: ["Charged", formatMoney(charged), ""] },
          {
            cells: [
              "Expected",
              formatMoney(expected),
              <Compared difference={charged - expected} />,
            ],
          },
          ...(hasFewerRides
            ? [
                {
                  cells: [
                    "Expected with fewer rides",
                    formatMoney(expectedWithoutFreeRides),
                    <Compared
                      difference={charged - expectedWithoutFreeRides}
                    />,
                  ],
                },
              ]
            : []),
        ]}
      />
      {hasFewerRides && (
        <p class="note">
          “Fewer rides” leaves out free ones that shouldn't have been free,
          since you may not have taken them otherwise.
        </p>
      )}
      {differences.length > 0 && (
        <Table
          label="Rides charged differently"
          columns={[
            { header: "Charged differently" },
            { header: "Charged", align: "right" },
            { header: "Expected", align: "right" },
            { header: "Week of" },
          ]}
          rows={differences.flatMap(differenceRows)}
        />
      )}
      {differences.some(({ kind }) => kind === "uncounted") && (
        <p class="note">
          OMNY left the “not counted” rides out of the capped week that started
          after them.
        </p>
      )}
    </section>
  );
}

function FareCaps({
  summary,
  results,
}: SectionProps & { readonly results: readonly FareCapResult[] }) {
  function row(
    name: string,
    fares: readonly Cents[],
    cost: Cents,
    saved: Cents,
    capsHit: number,
  ): Row {
    return {
      cells: [
        name,
        formatFares(fares),
        formatCount(capsHit),
        formatPerRide(cost, summary.rides.length),
        formatMoney(cost),
        <span class="good">{formatMoney(saved)}</span>,
        formatPercent(saved, cost + saved),
      ],
      bar: saved,
    };
  }
  return (
    <section>
      <h2>Fare caps</h2>
      <p class="note">
        What your subway and bus rides would have cost with other caps, without
        transfers.
      </p>
      <Table
        label="Fare caps"
        columns={[
          { header: "Cap" },
          { header: "Fare" },
          { header: "Reached", align: "right" },
          { header: "Per ride", align: "right" },
          { header: "Cost", align: "right" },
          { header: "Saved", align: "right" },
          NUMBER,
        ]}
        rows={[
          row(
            "What you paid",
            summary.rides.map(({ time }) => fareOn(dateOf(time))),
            summary.rideFare,
            summary.fareCapSaved,
            summary.weeksCapped,
          ),
          ...results.map(({ cap, fares, uncappedFare, cappedFare, capsHit }) =>
            row(
              `${formatMoney(cap.cap).replace(/\.00$/, "")}/${cap.days} days`,
              fares,
              cappedFare,
              uncappedFare - cappedFare,
              capsHit,
            ),
          ),
        ]}
      />
    </section>
  );
}

export function SummaryView({ summary }: SectionProps) {
  const results = useMemo(
    () => COMPARED_CAPS.map((cap) => simulateFareCap(summary.allRides, cap)),
    [summary],
  );
  return (
    <>
      <Overview summary={summary} />
      <TrendsSection summary={summary} />
      <Money summary={summary} />
      <WeeklyCap summary={summary} />
      <FareCaps summary={summary} results={results} />
      <Rides summary={summary} />
    </>
  );
}
