import type { ComponentChildren } from "preact";

import { useMemo } from "preact/hooks";

import { cardsIn } from "../core/cards.ts";
import type { Cents } from "../core/money.ts";
import { countByHour } from "../core/ride-times.ts";
import type { Count, Summary } from "../core/summary.ts";
import { dateOf, newYorkTime } from "../core/time.ts";
import { capWeeks, type WeeklyCapDifference } from "../core/weekly-cap.ts";
import { CAP_WEEKS_NOTE, reachedText } from "../display/cap-weeks.ts";
import { splitCostText } from "../display/cards.ts";
import { currentWeekNote, untilFreeText } from "../display/current-week.ts";
import { halfFareText } from "../display/half-fares.ts";
import { oddChargesMessage } from "../display/odd-charges.ts";
import {
  cardEnd,
  cardName,
  formatCount,
  formatDate,
  formatMoney,
  formatPercent,
  formatPerRide,
  formatTime,
  modeName,
  titleCase,
} from "../display/format.ts";
import { imageDates } from "../display/summary-image.ts";
import type { ChangeAddress, Address } from "./address.ts";
import { CopyMessage } from "./copy-message.tsx";
import { HourHeatmap, HOURS_NOTE } from "./heatmap.tsx";
import { FareCaps } from "./fare-caps.tsx";
import { type Column, PARTIAL_NOTE, type Row, Table } from "./table.tsx";
import { SummaryImage } from "./summary-image.tsx";
import { TrendsSection, useGraphs } from "./trends-section.tsx";

const LABEL: Column = {};
const NUMBER: Column = { align: "right" };

interface SectionProps {
  readonly summary: Summary;
}

export function Tile({
  name,
  value,
  children,
}: {
  readonly name: string;
  readonly value: string;
  readonly children?: ComponentChildren;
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
  summary,
  header,
  counts,
  format,
}: SectionProps & {
  readonly header: string;
  readonly counts: readonly Count<T>[];
  readonly format: (value: T) => string;
}) {
  const total = counts.reduce((sum, { count }) => sum + count, 0);
  return (
    <Table
      label={header}
      image={{
        title: titleCase(`Trips by ${header.toLowerCase()}`),
        notes: [imageDates(summary)],
      }}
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
        <CountTable
          summary={summary}
          header="Mode"
          counts={summary.modes}
          format={modeName}
        />
        <CountTable
          summary={summary}
          header="Product type"
          counts={summary.productTypes}
          format={String}
        />
        <CountTable
          summary={summary}
          header="Fare"
          counts={summary.fares}
          format={formatMoney}
        />
      </div>
    </section>
  );
}

function CurrentWeeks({ summary }: SectionProps) {
  const today = dateOf(newYorkTime(Date.now()));
  return (
    <section>
      <h2>This week's cap</h2>
      <div class="tables">
        {summary.currentWeeks.map((week) => {
          const { card, spent, cap, end } = week;
          const isFree = week.ridesUntilFree === 0;
          return (
            <div key={card} class="week">
              <strong>
                {isFree
                  ? "Rides are free now"
                  : `${untilFreeText(week)} until they're free`}
              </strong>
              <div class="progress">
                <progress
                  aria-label={`Spent on the ${cardName(card).toLowerCase()}`}
                  max={cap}
                  value={spent}
                />
                <span>
                  {formatMoney(spent)} of {formatMoney(cap)}
                </span>
              </div>
              <p class="note">
                {cardName(card)}. The week's last day is {formatDate(end)}.
              </p>
            </div>
          );
        })}
      </div>
      <p class="note">{currentWeekNote(summary, today)}</p>
    </section>
  );
}

function RideTimes({ summary }: SectionProps) {
  const counts = useMemo(() => countByHour(summary.rides), [summary]);
  return (
    <section>
      <h2>When you ride</h2>
      <HourHeatmap
        counts={counts}
        image={{
          title: "When I Ride",
          notes: [imageDates(summary), HOURS_NOTE],
        }}
      />
      <p class="note">Subway and bus rides, without transfers.</p>
    </section>
  );
}

/** Only if there's more than one card. */
function ByCard({ summary }: SectionProps) {
  const { cards, splitCost } = useMemo(() => cardsIn(summary), [summary]);
  if (cards.length < 2) {
    return null;
  }
  return (
    <section>
      <h2>By card</h2>
      <Table
        label="Cards"
        image={{ title: "Rides by Card", notes: [imageDates(summary)] }}
        columns={[
          { header: "Card" },
          { header: "Rides", align: "right" },
          { header: "Capped", align: "right" },
          { header: "Paid", align: "right" },
        ]}
        rows={cards.map(({ card, rides, weeksCapped, totalFare }) => ({
          cells: [
            cardName(card),
            formatCount(rides),
            formatCount(weeksCapped),
            formatMoney(totalFare),
          ],
          bar: totalFare,
        }))}
      />
      <p class="note">{splitCostText(splitCost)}</p>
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
        image={{ title: "Money", notes: [imageDates(summary)] }}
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
          ...(summary.halfFareRides > 0
            ? [
                {
                  cells: [
                    "Saved by half fares",
                    <span class="good">
                      {formatMoney(summary.halfFareSaved)}
                    </span>,
                    "",
                  ],
                },
              ]
            : []),
        ]}
      />
      {summary.halfFareRides > 0 && (
        <p class="note">{halfFareText(summary.halfFareRides)}</p>
      )}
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

function CapWeeks({ summary }: SectionProps) {
  const weeks = useMemo(
    () => capWeeks(summary.allRides, summary.allPeriods, summary),
    [summary],
  );
  if (weeks.length === 0) {
    return null;
  }
  const hasCards = new Set(weeks.map(({ card }) => card)).size > 1;
  return (
    <details>
      <summary>Each week of the cap</summary>
      <p class="note">{CAP_WEEKS_NOTE}</p>
      <Table
        label="Each week of the cap"
        image={{
          title: "Each Week of the Cap",
          notes: [
            imageDates(summary),
            ...(weeks.some(({ isPartial }) => isPartial) ? [PARTIAL_NOTE] : []),
          ],
        }}
        columns={[
          { header: "First ride" },
          ...(hasCards ? [{ header: "Card" }] : []),
          { header: "Last day" },
          { header: "Reached" },
          { header: "Rides", align: "right" },
          { header: "Free", align: "right" },
          { header: "Saved", align: "right" },
          { header: "Paid", align: "right" },
        ]}
        rows={weeks.map((week) => ({
          cells: [
            `${formatDate(dateOf(week.first))}${week.isPartial ? "*" : ""}`,
            ...(hasCards ? [cardEnd(week.card)] : []),
            formatDate(week.end),
            <span class={week.reached === null ? "" : "good"}>
              {reachedText(week)}
            </span>,
            formatCount(week.rides),
            formatCount(week.freeRides),
            formatMoney(week.saved),
            formatMoney(week.paid),
          ],
          bar: week.paid,
        }))}
      />
      {weeks.some(({ isPartial }) => isPartial) && (
        <p class="note">{PARTIAL_NOTE}</p>
      )}
    </details>
  );
}

function WeeklyCap({ summary }: SectionProps) {
  const check = summary.weeklyCapCheck;
  const { charged, expected, expectedWithoutFreeRides, differences } = check;
  const message = oddChargesMessage(differences);
  const hasFewerRides = expectedWithoutFreeRides !== expected;
  return (
    <section>
      <h2>Weekly cap</h2>
      <Table
        label="Weekly cap"
        image={{ title: "Weekly Cap", notes: [imageDates(summary)] }}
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
      {message !== null && <CopyMessage message={message} />}
      {differences.some(({ kind }) => kind === "uncounted") && (
        <p class="note">
          OMNY left the “not counted” rides out of the capped week that started
          after them.
        </p>
      )}
      <CapWeeks summary={summary} />
    </section>
  );
}

interface SummaryViewProps extends SectionProps {
  readonly address: Address;
  readonly onChange: ChangeAddress;
}

export function SummaryView({ summary, address, onChange }: SummaryViewProps) {
  const graphs = useGraphs(summary, address);
  return (
    <>
      <Overview summary={summary} />
      <CurrentWeeks summary={summary} />
      <TrendsSection graphs={graphs} address={address} onChange={onChange} />
      <Money summary={summary} />
      <WeeklyCap summary={summary} />
      <FareCaps summary={summary} address={address} onChange={onChange} />
      <RideTimes summary={summary} />
      <ByCard summary={summary} />
      <Rides summary={summary} />
      <SummaryImage summary={summary} address={address} graphs={graphs} />
    </>
  );
}
