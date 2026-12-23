import { useMemo, useState } from "preact/hooks";

import type { Summary } from "../core/summary.ts";
import { type TrendPoint, trends, type TrendUnit } from "../core/trends.ts";
import { formatCount } from "../display/format.ts";
import {
  MEASURES,
  PAID,
  PER_RIDE,
  PER_WEEK,
  pointName,
  RIDES,
  SAVED,
  WEEKS_CAPPED,
} from "../display/measures.ts";
import { Chart } from "./chart.tsx";
import { Table } from "./table.tsx";

const UNITS = [
  { unit: "month", name: "By month" },
  { unit: "year", name: "By year" },
] as const;

function TrendTable({
  unit,
  points,
}: {
  readonly unit: TrendUnit;
  readonly points: readonly TrendPoint[];
}) {
  // The bars show what's paid, so it's last, next to them.
  const measures = [
    RIDES,
    { ...PER_WEEK, name: "Per week" },
    { ...WEEKS_CAPPED, name: "Capped" },
    { ...SAVED, name: "Saved" },
    PER_RIDE,
    PAID,
  ];
  return (
    <Table
      label={unit === "month" ? "Each month" : "Each year"}
      columns={[
        { header: unit === "month" ? "Month" : "Year" },
        { header: "Days", align: "right" },
        ...measures.map(({ name }) => ({
          header: name,
          align: "right" as const,
        })),
      ]}
      rows={points.map((point) => ({
        cells: [
          `${pointName(point)}${point.isPartial ? "*" : ""}`,
          formatCount(point.days),
          ...measures.map(({ text }) => (point.days === 0 ? "–" : text(point))),
        ],
        bar: point.totalFare,
      }))}
    />
  );
}

export function TrendsSection({ summary }: { readonly summary: Summary }) {
  const [unit, setUnit] = useState<TrendUnit>("month");
  const points = useMemo(() => trends(summary, unit), [summary, unit]);
  const hasPartial = points.some(
    ({ days, isPartial }) => isPartial && days > 0,
  );
  const hasMissing = points.some(({ days }) => days === 0);
  const charts = (isMain: boolean) =>
    MEASURES.filter((measure) => measure.isMain === isMain).map((measure) => (
      // Without the unit, a chart would keep its place from the other one.
      <Chart
        key={`${measure.name} ${unit}`}
        measure={measure}
        unit={unit}
        points={points}
      />
    ));

  return (
    <section>
      <div class="heading">
        <h2>Over time</h2>
        <fieldset class="choice">
          <legend class="hidden">Show the graphs</legend>
          {UNITS.map((choice) => (
            <label key={choice.unit}>
              <input
                type="radio"
                name="unit"
                checked={unit === choice.unit}
                onChange={() => setUnit(choice.unit)}
              />
              <span>{choice.name}</span>
            </label>
          ))}
        </fieldset>
      </div>
      {(hasPartial || hasMissing) && (
        <p class="note">
          {hasPartial && (
            <>
              <span class="swatch" /> Your files have only part of this {unit}
              .{" "}
            </>
          )}
          {hasMissing && `A ${unit} without a line under it has no data.`}
        </p>
      )}
      <div class="charts">{charts(true)}</div>
      <details>
        <summary>More graphs</summary>
        <div class="charts">{charts(false)}</div>
      </details>
      <details>
        <summary>All the numbers</summary>
        <TrendTable unit={unit} points={points} />
        {points.some(({ isPartial }) => isPartial) && (
          <p class="note">* Only some of its days have data.</p>
        )}
      </details>
    </section>
  );
}
