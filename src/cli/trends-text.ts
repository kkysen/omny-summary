import type { TrendPoint } from "../core/trends.ts";
import { formatCount, MONTHS } from "../display/format.ts";
import {
  type Measure,
  MEASURES,
  PAID,
  PER_RIDE,
  PER_WEEK,
  pointName,
  RIDES,
  SAVED,
  WEEKS_CAPPED,
} from "../display/measures.ts";
import type { ChartColumn, Column, Layout } from "./layout.ts";

export interface Trends {
  readonly years: readonly TrendPoint[];
  readonly months: readonly TrendPoint[];
}

export const TREND_CHOICES = ["main", "all", "none"] as const;
export type TrendChoice = (typeof TREND_CHOICES)[number];

export function trendTable(
  layout: Layout,
  header: string,
  points: readonly TrendPoint[],
  choice: TrendChoice,
): string[] {
  // The bars show what's paid, so it's last, next to them.
  const measures = [
    { ...WEEKS_CAPPED, name: "Capped" },
    { ...SAVED, name: "Saved" },
    ...(choice === "all" ? [{ ...PER_WEEK, name: "Per week" }] : []),
    PER_RIDE,
    PAID,
  ];
  const columns: Column[] = [
    { header },
    { header: "Days", align: "right" },
    { header: "Rides", align: "right" },
    ...measures.map(({ name }) => ({ header: name, align: "right" as const })),
  ];
  return layout.table(
    columns,
    points.map((point) => ({
      cells: [
        `${pointName(point)}${point.isPartial ? "*" : ""}`,
        formatCount(point.days),
        ...[RIDES, ...measures].map(({ text }) =>
          point.days === 0 ? "-" : text(point),
        ),
      ],
      bar: point.totalFare,
    })),
  );
}

function chart(
  layout: Layout,
  measure: Measure,
  months: readonly TrendPoint[],
): string[] {
  const columns = months.map((point): ChartColumn => {
    const [group = "", month] = point.name.split("-");
    return {
      value: point.days === 0 ? null : measure.value(point),
      coverage:
        point.days === 0 ? "none" : point.isPartial ? "partial" : "full",
      label: MONTHS[Number(month) - 1] ?? "",
      group,
    };
  });
  const highest = months
    .filter((point) => point.days > 0)
    .reduce<TrendPoint | null>(
      (best, point) =>
        best && (measure.value(best) ?? 0) >= (measure.value(point) ?? 0)
          ? best
          : point,
      null,
    );
  return layout.columnChart(
    measure.name,
    highest ? measure.text(highest) : "",
    columns,
  );
}

export function trendsText(
  layout: Layout,
  { years, months }: Trends,
  choice: TrendChoice,
): string[] {
  if (choice === "none") {
    return [];
  }
  const shown = layout.lastThatFit(months);
  const measures = MEASURES.filter(({ isMain }) => isMain || choice === "all");
  // One column isn't a trend.
  const charts =
    layout.hasBars && shown.length > 1
      ? measures.map((measure) => chart(layout, measure, shown))
      : [];
  const notes = [
    ...(years.some((year) => year.isPartial)
      ? ["* Only some of its days have data."]
      : []),
    ...(charts.length > 0 && shown.some((month) => month.isPartial)
      ? ["Months with a dotted line under them are only partly in the data."]
      : []),
    ...(charts.length > 0 && shown.length < months.length
      ? [`Only the last ${shown.length} of ${months.length} months fit.`]
      : []),
  ];
  return [
    layout.section(
      "Over time",
      trendTable(layout, "Year", years, choice),
      ...(layout.hasBars
        ? charts
        : [trendTable(layout, "Month", months, choice)]),
      notes.flatMap((note) => layout.note(note)),
    ),
  ];
}
