import type { RefObject } from "preact";
import { useMemo, useState } from "preact/hooks";

import type { Summary } from "../core/summary.ts";
import { type TrendPoint, trends, type TrendUnit } from "../core/trends.ts";
import { CAP_CALENDAR_NOTE } from "../display/cap-weeks.ts";
import {
  dayStartNote,
  formatCount,
  titleCase,
  WEEKDAY_NAMES,
} from "../display/format.ts";
import {
  measuresFor,
  PAID,
  PER_RIDE,
  PER_WEEK,
  pointName,
  RIDES,
  SAVED,
  WEEKS_CAPPED,
} from "../display/measures.ts";
import type { Address, ChangeAddress } from "./address.ts";
import { Chart, plotWidthOf, useWidth } from "./chart.tsx";
import { DayStartChoice } from "./day-start.tsx";
import { PARTIAL_DAY_NOTE, PARTIAL_NOTE, Table } from "./table.tsx";
import {
  fullView,
  isFull,
  MIN_COLUMNS,
  type View,
  wholeColumns,
  zoom,
} from "./zoom.ts";

const UNITS = [
  { unit: "day", name: "By day" },
  { unit: "week", name: "By week" },
  { unit: "month", name: "By month" },
  { unit: "year", name: "By year" },
] as const;

const HEADERS = {
  year: "Year",
  month: "Month",
  week: "Week of",
  day: "Day",
} as const;

function TrendTable({ unit, points, dayNote }: Omit<Graphs, "view">) {
  const isByDay = unit === "day";
  // The dashes already show the days without any data.
  const isStarred = ({ days, isPartial }: TrendPoint) =>
    isPartial && (days > 0 || !isByDay);
  const partialNote = isByDay ? PARTIAL_DAY_NOTE : PARTIAL_NOTE;
  const hasStar = points.some(isStarred);
  // The bars show what's paid, so it's last, next to them.
  const measures = [
    RIDES,
    ...(measuresFor(unit).includes(PER_WEEK)
      ? [{ ...PER_WEEK, name: "Per week" }]
      : []),
    { ...WEEKS_CAPPED, name: "Capped" },
    { ...SAVED, name: "Saved" },
    PER_RIDE,
    PAID,
  ];
  return (
    <>
      <Table
        label={`Each ${unit}`}
        image={{
          title: titleCase(`Each ${unit}`),
          notes: [
            ...(hasStar ? [partialNote] : []),
            ...(dayNote === null ? [] : [dayNote]),
          ],
        }}
        columns={[
          { header: HEADERS[unit] },
          ...(isByDay ? [] : [{ header: "Days", align: "right" as const }]),
          ...measures.map(({ name }) => ({
            header: name,
            align: "right" as const,
          })),
        ]}
        rows={points.map((point) => ({
          cells: [
            `${pointName(point)}${isStarred(point) ? "*" : ""}`,
            ...(isByDay ? [] : [formatCount(point.days)]),
            ...measures.map(({ text }) =>
              point.days === 0 ? "–" : text(point),
            ),
          ],
          bar: point.totalFare,
        }))}
      />
      {hasStar && <p class="note">{partialNote}</p>}
    </>
  );
}

/** How much each press of a button zooms. */
const ZOOM_STEP = 1.6;

/** Everything, except that each day has a pixel, so on a phone it's only the newest ones. */
function firstView(count: number, unit: TrendUnit, width: number): View {
  const days = Math.max(MIN_COLUMNS, plotWidthOf(width));
  return unit === "day"
    ? { start: Math.max(0, count - days), end: count }
    : fullView(count);
}

/** The graphs' zoom, which starts over when `points` change. */
function useView(
  points: readonly TrendPoint[],
  unit: TrendUnit,
  width: number,
): [View, (change: (view: View) => View) => void] {
  const [zoomed, setZoomed] = useState<{
    readonly points: readonly TrendPoint[];
    readonly view: View;
  } | null>(null);
  const viewOf = (state: typeof zoomed) =>
    state?.points === points
      ? state.view
      : firstView(points.length, unit, width);
  return [
    viewOf(zoomed),
    (change) => setZoomed((state) => ({ points, view: change(viewOf(state)) })),
  ];
}

function ZoomControls({
  points,
  view,
  onView,
}: {
  readonly points: readonly TrendPoint[];
  readonly view: View;
  readonly onView: (change: (view: View) => View) => void;
}) {
  const count = points.length;
  const { start, end } = wholeColumns(view, count);
  const [first, last] = [points[start], points[end - 1]];
  const isAll = isFull(view, count);
  const zoomBy = (factor: number) =>
    // The newest ones are the most useful, so stay there unless it was moved.
    onView((view) => zoom(view, count, factor, view.end >= count ? 1 : 0.5));
  return (
    <div class="zoom">
      <button
        type="button"
        aria-label="Zoom out"
        disabled={isAll}
        onClick={() => zoomBy(1 / ZOOM_STEP)}
      >
        −
      </button>
      <button
        type="button"
        aria-label="Zoom in"
        disabled={view.end - view.start <= MIN_COLUMNS}
        onClick={() => zoomBy(ZOOM_STEP)}
      >
        +
      </button>
      <button
        type="button"
        disabled={isAll}
        onClick={() => onView(() => fullView(count))}
      >
        Show all
      </button>
      <span class="note">
        {isAll || !first || !last
          ? "Or pinch a graph, or scroll on it with Ctrl held."
          : `${pointName(first)} to ${pointName(last)}. Drag a graph to move.`}
      </span>
    </div>
  );
}

/** What the graphs show now. */
export interface Graphs {
  readonly unit: TrendUnit;
  readonly points: readonly TrendPoint[];
  readonly view: View;
  /** When a day starts, if they're by day and it isn't midnight. */
  readonly dayNote: string | null;
}

interface GraphState extends Graphs {
  /** For what the graphs are in, to know how wide they are. */
  readonly ref: RefObject<HTMLDivElement | null>;
  readonly setUnit: (unit: TrendUnit) => void;
  readonly changeView: (change: (view: View) => View) => void;
}

export function useGraphs(
  summary: Summary,
  { weekStart, dayStart }: Address,
): GraphState {
  const [unit, setUnit] = useState<TrendUnit>("week");
  const { ref, width } = useWidth();
  const points = useMemo(
    () => trends(summary, unit, weekStart, dayStart),
    [summary, unit, weekStart, dayStart],
  );
  const [view, changeView] = useView(points, unit, width);
  const dayNote =
    unit === "day" && dayStart > 0 ? dayStartNote(dayStart) : null;
  return { unit, setUnit, points, view, changeView, dayNote, ref };
}

interface TrendsSectionProps {
  readonly graphs: GraphState;
  readonly address: Address;
  readonly onChange: ChangeAddress;
}

export function TrendsSection(props: TrendsSectionProps) {
  const { graphs, address, onChange } = props;
  const { unit, setUnit, points, view, changeView, dayNote } = graphs;
  const { weekStart } = address;
  const hasPartial = points.some(
    ({ days, isPartial }) => isPartial && days > 0,
  );
  const hasMissing = points.some(({ days }) => days === 0);
  const charts = (isMain: boolean) =>
    measuresFor(unit)
      .filter((measure) => measure.isMain === isMain)
      .map((measure) => (
        // Without the unit and the weeks, a chart would keep its place from the other ones.
        <Chart
          key={`${measure.name} ${unit} ${weekStart}`}
          measure={measure}
          unit={unit}
          points={points}
          view={view}
          dayNote={dayNote}
          onView={changeView}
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
      {unit === "day" && (
        <p>
          <label>
            A day starts at{" "}
            <DayStartChoice address={address} onChange={onChange} />
          </label>
        </p>
      )}
      {unit === "week" && (
        <p>
          <label>
            Weeks:{" "}
            <select
              class="day-choice"
              value={weekStart}
              onChange={({ currentTarget }) =>
                onChange({
                  weekStart:
                    currentTarget.value === "cap"
                      ? "cap"
                      : Number(currentTarget.value),
                })
              }
            >
              <option value="cap">OMNY caps</option>
              {WEEKDAY_NAMES.map((name, day) => (
                <option key={name} value={day}>
                  From {name}
                </option>
              ))}
            </select>
          </label>
        </p>
      )}
      {unit === "week" && weekStart === "cap" && (
        <p class="note">{CAP_CALENDAR_NOTE}</p>
      )}
      {(hasPartial || hasMissing) && (
        <p class="note">
          {hasPartial && (
            <>
              <span class="swatch" /> Your files, or the dates you chose, have
              only part of this {unit}.{" "}
            </>
          )}
          {hasMissing && `A ${unit} without a line under it has no data.`}
        </p>
      )}
      {points.length > MIN_COLUMNS && (
        <ZoomControls points={points} view={view} onView={changeView} />
      )}
      <div class="charts" ref={graphs.ref}>
        {charts(true)}
      </div>
      <p class="note">
        A saved graph is what you see here, along with its dates and amounts.
      </p>
      <details>
        <summary>More graphs</summary>
        <div class="charts">{charts(false)}</div>
      </details>
      <details>
        <summary>All the numbers</summary>
        <TrendTable unit={unit} points={points} dayNote={dayNote} />
      </details>
    </section>
  );
}
