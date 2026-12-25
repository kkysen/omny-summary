import type { ComponentChildren } from "preact";
import { useMemo, useState } from "preact/hooks";

import type { Export } from "../core/export.ts";
import { addDays, type LocalDate, newYorkTime, weekday } from "../core/time.ts";
import {
  type CalendarDay,
  defaultYear,
  wrap,
  type Wrapped,
  yearsWithTrips,
} from "../core/wrapped.ts";
import {
  formatCount,
  formatDate,
  formatHour,
  formatPercent,
  MONTHS,
  WEEKDAYS,
} from "../display/format.ts";
import {
  missingText,
  STYLE_REASONS,
  styleText,
  styleWithArticle,
  wrappedFacts,
  wrappedTitle,
} from "../display/wrapped-text.ts";
import type { Address, ChangeAddress } from "./address.ts";
import { HourHeatmap, HOURS_NOTE } from "./heatmap.tsx";
import { Savable } from "./save.tsx";
import { ShareImage } from "./share-image.tsx";
import { Tile } from "./summary-view.tsx";
import { Table } from "./table.tsx";

function dayText({ date, rides }: CalendarDay): string {
  const count =
    rides === null
      ? "no data"
      : `${formatCount(rides)} ${rides === 1 ? "ride" : "rides"}`;
  return `${WEEKDAYS[weekday(date)]}, ${formatDate(date)}: ${count}`;
}

/** Each month as its own small calendar, which fits on any screen. */
function Calendar({
  calendar,
  year,
}: {
  readonly calendar: readonly CalendarDay[];
  readonly year: number;
}) {
  const [active, setActive] = useState<LocalDate | null>(null);
  const max = Math.max(1, ...calendar.map(({ rides }) => rides ?? 0));
  const months = [...Map.groupBy(calendar, ({ date }) => date.slice(0, 7))];
  const activeDay = calendar.find(({ date }) => date === active);
  return (
    <>
      <Savable
        text={{
          title: `My Rides in ${year}`,
          notes: ["Bluer days have more rides."],
        }}
      >
        <div
          class="months"
          // The table below has the same numbers in a form that can be read out.
          aria-hidden="true"
          onPointerLeave={(event) => {
            if (event.pointerType === "mouse") {
              setActive(null);
            }
          }}
        >
          {months.map(([month, days]) => (
            <div key={month}>
              <div class="month-name">{MONTHS[Number(month.slice(5)) - 1]}</div>
              <div class="month">
                {days.map((day, i) => {
                  const share =
                    day.rides === null || day.rides === 0
                      ? 0
                      : 0.12 + 0.88 * (day.rides / max);
                  return (
                    <span
                      key={day.date}
                      class={[
                        "cell",
                        ...(day.rides === null ? ["none"] : []),
                        ...(day.date === active ? ["active"] : []),
                      ].join(" ")}
                      style={{
                        "--share": share,
                        ...(i === 0
                          ? { gridColumnStart: weekday(day.date) + 1 }
                          : {}),
                      }}
                      onPointerEnter={() => setActive(day.date)}
                      onPointerDown={() => setActive(day.date)}
                    />
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </Savable>
      <p class="heatmap-value" aria-hidden="true">
        {activeDay
          ? dayText(activeDay)
          : "Point at a day, or tap it, to see how many rides it has."}
      </p>
      <details>
        <summary>The rides in each week</summary>
        <Table
          label="Rides in each week"
          image={{ title: `Rides in Each Week of ${year}`, notes: [] }}
          columns={[{ header: "Week of" }, { header: "Rides", align: "right" }]}
          rows={weekRows(calendar)}
        />
      </details>
    </>
  );
}

function weekRows(calendar: readonly CalendarDay[]) {
  const weeks = Map.groupBy(
    calendar.filter(({ rides }) => rides !== null),
    ({ date }) => addDays(date, -weekday(date)),
  );
  return [...weeks].map(([monday, days]) => {
    const rides = days.reduce((sum, { rides }) => sum + (rides ?? 0), 0);
    return { cells: [formatDate(monday), formatCount(rides)], bar: rides };
  });
}

function Style({ wrapped }: { readonly wrapped: Wrapped }) {
  const { style, styleShares, summary } = wrapped;
  return (
    <details>
      <summary>How your style is chosen</summary>
      <Table
        label="Styles"
        columns={[
          { header: "Style" },
          { header: "Your rides", align: "right" },
          { header: "Needs", align: "right" },
          { header: "That were" },
        ]}
        rows={styleShares.map(({ name, rides, needed }) => ({
          cells: [
            name === style ? <strong>{name}</strong> : name,
            formatPercent(rides, summary.rides.length),
            `${needed}%`,
            STYLE_REASONS[name],
          ],
        }))}
      />
      <p class="note">
        It's the one you're furthest past, or an All-Rounder if there isn't one.
      </p>
    </details>
  );
}

interface WrappedViewProps {
  readonly exports: readonly Export[];
  readonly address: Address;
  readonly onChange: ChangeAddress;
}

/** A look back on one year of rides. */
export function WrappedView({ exports, address, onChange }: WrappedViewProps) {
  const { year, dayStart } = address;
  const now = newYorkTime(Date.now());
  const years = useMemo(() => yearsWithTrips(exports), [exports]);
  // A link can have a year that these files don't.
  const shown =
    year !== null && years.includes(year) ? year : defaultYear(exports, now);
  const today = now.slice(0, 10);
  const wrapped = useMemo(
    () => wrap(exports, shown, now, dayStart),
    // Only the date matters, not every second.
    [exports, shown, today, dayStart],
  );
  const missing = missingText(wrapped);
  const [first, ...others] = wrappedFacts(wrapped);
  const group = (
    { title, facts }: NonNullable<typeof first>,
    children?: ComponentChildren,
  ) => (
    <section key={title}>
      <h2>{title}</h2>
      <dl class="tiles facts">
        {facts.map(({ name, value, detail }) => (
          <Tile key={name} name={name} value={value}>
            {detail}
          </Tile>
        ))}
      </dl>
      {children}
    </section>
  );

  return (
    <>
      <section class="wrapped">
        <div class="heading">
          <h2>{wrappedTitle(wrapped)}</h2>
          <label>
            Year{" "}
            <select
              class="year-choice"
              value={shown}
              onChange={({ currentTarget }) =>
                onChange({ year: Number(currentTarget.value) })
              }
            >
              {years.map((year) => (
                <option key={year} value={year}>
                  {year}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p class="style-name">You're {styleWithArticle(wrapped)}</p>
        <p>{styleText(wrapped)}</p>
        {missing !== null && <p class="missing">{missing}</p>}
        <Style wrapped={wrapped} />
      </section>
      {first &&
        group(
          first,
          <label>
            For the busiest day and week, a day starts at{" "}
            <select
              class="hour-choice"
              value={dayStart}
              onChange={({ currentTarget }) =>
                onChange({ dayStart: Number(currentTarget.value) })
              }
            >
              {Array.from({ length: 24 }, (_, hour) => (
                <option key={hour} value={hour}>
                  {hour === 0 ? "midnight" : formatHour(hour)}
                </option>
              ))}
            </select>
          </label>,
        )}
      <section>
        <h2>Every day</h2>
        <Calendar calendar={wrapped.calendar} year={shown} />
      </section>
      <section>
        <h2>Your hours</h2>
        <HourHeatmap
          counts={wrapped.hours}
          image={{ title: `When I Rode in ${shown}`, notes: [HOURS_NOTE] }}
        />
      </section>
      {others.map((other) => group(other))}
      <ShareImage wrapped={wrapped} />
    </>
  );
}
