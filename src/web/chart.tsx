import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";

import type { TrendPoint, TrendUnit } from "../core/trends.ts";
import { formatCount, MONTHS, titleCase } from "../display/format.ts";
import { type Measure, pointName } from "../display/measures.ts";
import { graphFile, type ImageText } from "./image-file.ts";
import { SaveButtons } from "./save.tsx";
import { niceTicks, tickLabels } from "./scale.ts";
import {
  isFull,
  MIN_COLUMNS,
  pan,
  reveal,
  type View,
  wholeColumns,
  zoom,
} from "./zoom.ts";

const TOP = 10;
const BASELINE = 160;
/** Enough for `$1,000` beside the axis. */
const LEFT = 52;
const RIGHT = 8;
const MAX_COLUMN_WIDTH = 24;
const CORNER = 4;
/** Columns closer together than this go on whole pixels, since they'd blur otherwise. */
const THIN_SLOT = 4;
/** Enough for a label like `Jan`. */
const MIN_MONTH_WIDTH = 28;
/** Enough for a label like `28`. */
const MIN_DAY_WIDTH = 20;

/** If there's room for the days' numbers. */
function hasDays(slot: number, unit: TrendUnit): boolean {
  return unit === "day" && slot >= MIN_DAY_WIDTH;
}

/** If there's room for the months' names. A month has at least 4 weeks. */
function hasMonths(slot: number, unit: TrendUnit): boolean {
  switch (unit) {
    case "year":
      return false;
    case "month":
      return slot >= MIN_MONTH_WIDTH;
    case "week":
      return slot * 4 >= MIN_MONTH_WIDTH;
    case "day":
      return slot * 28 >= MIN_MONTH_WIDTH;
  }
}

/** Enough for a label like `2026`. */
const MIN_YEAR_WIDTH = 36;
/** Enough for a label like `Jan 2026`. */
const MIN_MONTH_YEAR_WIDTH = 64;

/** How far a drag has to go before it's not a tap. */
const MIN_DRAG = 5;
/** The closest that 2 fingers count as, so that they can't zoom by a huge amount. */
const MIN_PINCH = 20;
/** The most of one step of a wheel to use, since a mouse's are much bigger than a trackpad's. */
const MAX_WHEEL_STEP = 30;

/** If it has less than usual, why. */
function coverage({ days, isPartial }: TrendPoint, unit: TrendUnit): string {
  if (days === 0) {
    return "";
  }
  const length = `${formatCount(days)} ${days === 1 ? "day" : "days"}`;
  if (isPartial) {
    return unit === "day"
      ? "Only part of the day"
      : `Only ${length} of the ${unit}`;
  }
  return unit === "week" && days < 7
    ? `Only ${length}, between OMNY's weeks`
    : "";
}

/** A column with only its top corners rounded. */
function columnPath(x: number, y: number, width: number): string {
  // Rounding a thin one would only blur it.
  const radius = width <= 2 ? 0 : Math.min(CORNER, width / 2, BASELINE - y);
  return [
    `M${x} ${BASELINE}V${y + radius}`,
    `q0 ${-radius} ${radius} ${-radius}`,
    `H${x + width - radius}`,
    `q${radius} 0 ${radius} ${radius}`,
    `V${BASELINE}Z`,
  ].join("");
}

/** Where a column is from left to right, in the `slot` around its `middle`. */
function columnPlace(
  middle: number,
  slot: number,
): { readonly x: number; readonly width: number } {
  const left = middle - slot / 2;
  if (slot >= THIN_SLOT) {
    const width = Math.min(MAX_COLUMN_WIDTH, slot - Math.min(2, slot / 3));
    return { x: middle - width / 2, width };
  }
  const x = Math.round(left);
  // Without room for a gap, the ones next to each other blend together.
  const width = slot >= 2 ? Math.floor(slot) - 1 : Math.round(left + slot) - x;
  return { x, width: Math.max(1, width) };
}

/** How much of a graph's `width` has columns. */
export function plotWidthOf(width: number): number {
  return Math.max(1, width - LEFT - RIGHT);
}

/** The width of an element in the page, which changes along with it. */
export function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) {
      return;
    }
    setWidth(element.clientWidth);
    const observer = new ResizeObserver(() => setWidth(element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
}

/** Where everything goes in a graph. */
function layout(
  { measure, points }: Pick<ChartProps, "measure" | "points">,
  shown: View,
  width: number,
) {
  const values = points.map((point) =>
    point.days === 0 ? null : measure.value(point),
  );
  const ticks = niceTicks(Math.max(0, ...values.map((value) => value ?? 0)));
  const top = ticks.at(-1) ?? 1;
  const plotWidth = plotWidthOf(width);
  const slot = plotWidth / (shown.end - shown.start);
  return {
    values,
    ticks,
    labels: tickLabels(ticks, measure.unit),
    plotWidth,
    slot,
    yOf: (value: number) => BASELINE - (value / top) * (BASELINE - TOP),
    middleOf: (i: number) => LEFT + (i - shown.start + 0.5) * slot,
  };
}

type Layout = ReturnType<typeof layout>;

function graphHeight(slot: number, unit: TrendUnit): number {
  return BASELINE + (hasMonths(slot, unit) ? 40 : 24);
}

function Ticks({
  layout: { ticks, labels, yOf },
  width,
}: {
  readonly layout: Layout;
  readonly width: number;
}) {
  return (
    <>
      {ticks.map((tick, i) => (
        <g key={tick} aria-hidden="true">
          {tick > 0 && (
            <line
              class="grid"
              x1={LEFT}
              x2={width - RIGHT}
              y1={yOf(tick)}
              y2={yOf(tick)}
            />
          )}
          <text class="tick" x={LEFT - 8} y={yOf(tick)} dy="0.32em">
            {labels[i]}
          </text>
        </g>
      ))}
    </>
  );
}

function Column({
  layout: { values, slot, yOf, middleOf },
  point,
  i,
}: {
  readonly layout: Layout;
  readonly point: TrendPoint;
  readonly i: number;
}) {
  const value = values[i] ?? 0;
  const middle = middleOf(i);
  const { x, width } = columnPlace(middle, slot);
  return (
    <>
      {value > 0 && (
        <path
          class={point.isPartial ? "partial" : "full"}
          d={columnPath(
            x,
            // Never too short to see.
            Math.min(BASELINE - 1, yOf(value)),
            width,
          )}
        />
      )}
      {point.days > 0 && (
        <line
          class="baseline"
          x1={middle - slot / 2}
          x2={middle + slot / 2}
          y1={BASELINE + 0.5}
          y2={BASELINE + 0.5}
        />
      )}
    </>
  );
}

/** The height of a graph with 2 rows of labels, which is the most it can be. */
export const PLOT_HEIGHT = BASELINE + 40;

/** Only what a graph looks like, inside of another `svg`. */
export function Plot({
  measure,
  unit,
  points,
  view,
  width,
}: Omit<ChartProps, "onView" | "dayNote"> & { readonly width: number }) {
  const shown = wholeColumns(view, points.length);
  const place = layout({ measure, points }, shown, width);
  const visible = points.slice(shown.start, shown.end);
  return (
    <>
      <Ticks layout={place} width={width} />
      {visible.map((point, n) => (
        <Column
          key={point.name}
          layout={place}
          point={point}
          i={shown.start + n}
        />
      ))}
      <XLabels points={visible} unit={unit} slot={place.slot} />
    </>
  );
}

/** What a graph is of, for when it's not on the page. */
export function graphTitle(measure: Measure, unit: TrendUnit): string {
  return titleCase(`${measure.longName ?? measure.name} by ${unit}`);
}

/** What the page says around the graphs. */
function graphText(
  measure: Measure,
  unit: TrendUnit,
  shown: readonly TrendPoint[],
  dayNote: string | null,
): ImageText {
  const [first] = shown;
  const last = shown.at(-1);
  return {
    title: graphTitle(measure, unit),
    notes: [
      ...(first && last
        ? [
            `${unit === "week" ? "Weeks of " : ""}${pointName(first)} to ${pointName(last)}`,
          ]
        : []),
      ...(shown.some(({ days, isPartial }) => isPartial && days > 0)
        ? [`Lighter columns only have data for part of the ${unit}.`]
        : []),
      ...(dayNote === null ? [] : [dayNote]),
    ],
  };
}

interface ChartProps {
  readonly measure: Measure;
  readonly unit: TrendUnit;
  readonly points: readonly TrendPoint[];
  /** The columns to show. */
  readonly view: View;
  /** When a day starts, if it isn't midnight, for an image of it. */
  readonly dayNote: string | null;
  readonly onView: (change: (view: View) => View) => void;
}

/**
 * A column for each year, month, week, or day.
 * Pointing at one, tapping it, or moving to it with the arrow keys shows its exact number.
 * Pinching, or scrolling with Ctrl held, zooms in, and then dragging moves it.
 */
export function Chart(props: ChartProps) {
  const { measure, unit, points, view, dayNote, onView } = props;
  const { ref, width } = useWidth();
  const svg = useRef<SVGSVGElement>(null);
  const [active, setActive] = useState<number | null>(null);
  /** The only column that Tab goes to. The arrow keys go to the others. */
  const [tabStop, setTabStop] = useState(points.length - 1);
  const columns = useRef<(SVGGElement | null)[]>([]);
  /** A column to focus once it's shown. */
  const nextFocus = useRef<number | null>(null);
  /** Where each finger or pressed mouse button was last used. */
  const pressed = useRef(new Map<number, number>());
  const isDragging = useRef(false);

  useLayoutEffect(() => {
    if (nextFocus.current !== null) {
      columns.current[nextFocus.current]?.focus();
      nextFocus.current = null;
    }
  });

  useEffect(() => {
    if (active === null) {
      return;
    }
    // Tapping somewhere else doesn't send this chart any event.
    const close = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !ref.current?.contains(event.target)
      ) {
        setActive(null);
      }
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [active, ref]);

  const count = points.length;
  const shown = wholeColumns(view, count);
  const isZoomed = !isFull(view, count);
  const canZoom = count > MIN_COLUMNS;
  const place = layout({ measure, points }, shown, width);
  const { values, plotWidth, slot, yOf, middleOf } = place;

  const text = graphText(
    measure,
    unit,
    points.slice(shown.start, shown.end),
    dayNote,
  );
  const textOf = (point: TrendPoint) =>
    point.days === 0 ? "No data" : measure.text(point);

  /** How far across the columns, from 0 to 1. */
  function shareAt(clientX: number): number {
    const left = ref.current?.getBoundingClientRect().left ?? 0;
    return Math.min(1, Math.max(0, (clientX - left - LEFT) / plotWidth));
  }

  function pointAt(clientX: number): void {
    const { start, end } = shown;
    const i = start + Math.floor(shareAt(clientX) * (end - start));
    setActive(Math.min(end - 1, i));
  }

  function onPointerDown(event: PointerEvent) {
    pressed.current.set(event.pointerId, event.clientX);
    if (
      event.pointerType !== "mouse" &&
      event.currentTarget instanceof Element
    ) {
      // The column under a finger can go away while it moves.
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    if (pressed.current.size === 1) {
      pointAt(event.clientX);
    } else {
      setActive(null);
    }
  }

  function onPointerMove(event: PointerEvent) {
    const { pointerId, clientX } = event;
    if (event.pointerType === "mouse" && event.buttons === 0) {
      // It can be let go outside of the graph.
      release(event);
    }
    const before = pressed.current.get(pointerId);
    if (before === undefined) {
      pointAt(clientX);
      return;
    }
    const other = [...pressed.current].find(([id]) => id !== pointerId)?.[1];
    if (other !== undefined) {
      pressed.current.set(pointerId, clientX);
      isDragging.current = true;
      if (canZoom) {
        const spread = (x: number) => Math.max(MIN_PINCH, Math.abs(x - other));
        const factor = spread(clientX) / spread(before);
        const at = shareAt((before + other) / 2);
        const moved = (clientX - before) / 2 / plotWidth;
        onView((view) => {
          const zoomed = zoom(view, count, factor, at);
          return pan(zoomed, count, -moved * (zoomed.end - zoomed.start));
        });
      }
      return;
    }
    if (!isZoomed) {
      // The finger left after a pinch isn't pointing at anything.
      if (!isDragging.current) {
        pointAt(clientX);
      }
      return;
    }
    if (!isDragging.current && Math.abs(clientX - before) < MIN_DRAG) {
      return;
    }
    if (!isDragging.current) {
      isDragging.current = true;
      if (event.currentTarget instanceof Element) {
        event.currentTarget.setPointerCapture(pointerId);
      }
    }
    setActive(null);
    pressed.current.set(pointerId, clientX);
    onView((view) => pan(view, count, (before - clientX) / slot));
  }

  function release({ pointerId }: PointerEvent) {
    pressed.current.delete(pointerId);
    if (pressed.current.size === 0) {
      isDragging.current = false;
    }
  }

  function onWheel(event: WheelEvent) {
    // Firefox can give lines instead of pixels.
    const scale = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
    const isSideways = Math.abs(event.deltaX) > Math.abs(event.deltaY);
    // Browsers say that Ctrl is held for a pinch on a trackpad.
    if (canZoom && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      const step = Math.min(
        MAX_WHEEL_STEP,
        Math.max(-MAX_WHEEL_STEP, event.deltaY * scale),
      );
      const at = shareAt(event.clientX);
      setActive(null);
      onView((view) => zoom(view, count, Math.exp(-step / 100), at));
    } else if (isZoomed && isSideways) {
      event.preventDefault();
      setActive(null);
      onView((view) => pan(view, count, (event.deltaX * scale) / slot));
    }
  }

  function onKeyDown(event: KeyboardEvent) {
    const current = active ?? tabStop;
    const targets: Partial<Record<string, number>> = {
      ArrowLeft: current - 1,
      ArrowRight: current + 1,
      Home: 0,
      End: points.length - 1,
    };
    const target = targets[event.key];
    if (event.key === "Escape") {
      setActive(null);
    } else if (
      target !== undefined &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey
    ) {
      event.preventDefault();
      const i = Math.min(count - 1, Math.max(0, target));
      if (i >= shown.start && i < shown.end) {
        columns.current[i]?.focus();
      } else {
        nextFocus.current = i;
        onView(() => reveal(shown, count, i));
      }
    }
  }

  const tabTarget = Math.min(shown.end - 1, Math.max(shown.start, tabStop));
  const activePoint =
    active === null || active < shown.start || active >= shown.end
      ? undefined
      : points[active];
  const activeCoverage = activePoint ? coverage(activePoint, unit) : "";
  return (
    <figure class="chart">
      <figcaption>
        {measure.name}
        <SaveButtons
          text={text}
          draw={() => svg.current && graphFile(svg.current, text)}
        />
      </figcaption>
      <div class={isZoomed ? "plot zoomed" : "plot"} ref={ref}>
        {width > 0 && (
          <svg
            ref={svg}
            width={width}
            height={graphHeight(slot, unit)}
            role="group"
            aria-label={`${measure.name} by ${unit}. Use the arrow keys to move between them.`}
            onPointerMove={onPointerMove}
            onPointerDown={onPointerDown}
            onPointerUp={release}
            onPointerCancel={release}
            onWheel={onWheel}
            onPointerLeave={(event) => {
              // A finger leaves as soon as it's lifted, but the number should stay.
              if (event.pointerType === "mouse") {
                setActive(null);
              }
            }}
            onKeyDown={onKeyDown}
          >
            <Ticks layout={place} width={width} />
            {points.slice(shown.start, shown.end).map((point, n) => {
              const i = shown.start + n;
              const x = LEFT + n * slot;
              return (
                <g
                  key={point.name}
                  ref={(element) => {
                    columns.current[i] = element;
                  }}
                  class={i === active ? "column active" : "column"}
                  role="img"
                  aria-label={[
                    pointName(point),
                    textOf(point),
                    coverage(point, unit),
                  ]
                    .filter((part) => part !== "")
                    .join(", ")}
                  tabIndex={i === tabTarget ? 0 : -1}
                  onFocus={() => {
                    setActive(i);
                    setTabStop(i);
                  }}
                  onBlur={() => setActive(null)}
                >
                  <rect
                    class="target"
                    x={x}
                    y={0}
                    width={slot}
                    height={BASELINE}
                  />
                  <Column layout={place} point={point} i={i} />
                </g>
              );
            })}
            <XLabels
              points={points.slice(shown.start, shown.end)}
              unit={unit}
              slot={slot}
            />
          </svg>
        )}
        {active !== null && activePoint && (
          <div
            class="tooltip"
            // The column's own label has the same text.
            aria-hidden="true"
            style={{
              left: `${Math.min(width - 80, Math.max(80, middleOf(active)))}px`,
              top: `${yOf(values[active] ?? 0) - 6}px`,
            }}
          >
            <strong>{textOf(activePoint)}</strong>
            <span>{pointName(activePoint)}</span>
            {activeCoverage !== "" && <span>{activeCoverage}</span>}
          </div>
        )}
      </div>
    </figure>
  );
}

interface XLabelsProps {
  readonly points: readonly TrendPoint[];
  readonly unit: TrendUnit;
  readonly slot: number;
}

/**
 * The months, if there's room, and each year under its first column.
 * If there's room for the days, they're above each month and its year instead.
 */
function XLabels({ points, unit, slot }: XLabelsProps) {
  const names = points.map(({ name }) => name.split("-"));
  const middleOf = (i: number) => LEFT + (i + 0.5) * slot;
  if (unit === "year") {
    return (
      <g aria-hidden="true">
        {names.map(([year], i) => (
          <text key={year} class="label" x={middleOf(i)} y={BASELINE + 18}>
            {year}
          </text>
        ))}
      </g>
    );
  }
  const showDays = hasDays(slot, unit);
  const showMonths = !showDays && hasMonths(slot, unit);
  const hasTwoRows = showDays || showMonths;
  // Several weeks or days are in the same month.
  const monthStarts = names.flatMap(([, month], i) =>
    month === names[i - 1]?.[1] ? [] : [{ month, i }],
  );
  const groups = names.map(([year = "", month]) =>
    showDays ? `${MONTHS[Number(month) - 1]} ${year}` : year,
  );
  const starts = groups.flatMap((name, i) =>
    name === groups[i - 1] ? [] : [{ name, i }],
  );
  const minWidth = showDays ? MIN_MONTH_YEAR_WIDTH : MIN_YEAR_WIDTH;
  return (
    <g aria-hidden="true">
      {showDays &&
        names.map(([, , day], i) => (
          <text
            key={points[i]?.name}
            class="label"
            x={middleOf(i)}
            y={BASELINE + 17}
          >
            {Number(day)}
          </text>
        ))}
      {showMonths &&
        monthStarts.map(({ month, i }, n) => {
          const end = monthStarts[n + 1]?.i ?? points.length;
          // The first and last months can have only a week or two.
          return (
            (end - i) * slot >= MIN_MONTH_WIDTH && (
              <text
                key={points[i]?.name}
                class="label"
                x={middleOf(i)}
                y={BASELINE + 17}
              >
                {MONTHS[Number(month) - 1]}
              </text>
            )
          );
        })}
      {starts.map(({ name, i }, n) => {
        const end = starts[n + 1]?.i ?? points.length;
        // It would run into the next one's, or off the edge.
        const fits = (end - i) * slot >= minWidth;
        return (
          <g key={name}>
            {i > 0 && (
              <line
                class="year"
                x1={LEFT + i * slot}
                x2={LEFT + i * slot}
                y1={BASELINE + 1}
                y2={BASELINE + (hasTwoRows ? 36 : 20)}
              />
            )}
            {fits && (
              <text
                class="label start"
                x={LEFT + i * slot + 5}
                y={BASELINE + (hasTwoRows ? 34 : 18)}
              >
                {name}
              </text>
            )}
          </g>
        );
      })}
    </g>
  );
}
