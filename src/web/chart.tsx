import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";

import type { TrendPoint, TrendUnit } from "../core/trends.ts";
import { formatCount, MONTHS } from "../display/format.ts";
import { type Measure, pointName } from "../display/measures.ts";
import { niceTicks, tickLabels } from "./scale.ts";

const TOP = 10;
const BASELINE = 160;
/** Enough for `$1,000` beside the axis. */
const LEFT = 52;
const RIGHT = 8;
const MAX_COLUMN_WIDTH = 24;
const CORNER = 4;
/** Enough for a label like `Jan`. */
const MIN_MONTH_WIDTH = 28;
/** If there's room for the months' names. A month has at least 4 weeks. */
function hasMonths(slot: number, unit: TrendUnit): boolean {
  switch (unit) {
    case "year":
      return false;
    case "month":
      return slot >= MIN_MONTH_WIDTH;
    case "week":
      return slot * 4 >= MIN_MONTH_WIDTH;
  }
}

/** Enough for a label like `2026`. */
const MIN_YEAR_WIDTH = 36;

/** If it has less than usual, why. */
function coverage({ days, isPartial }: TrendPoint, unit: TrendUnit): string {
  if (days === 0) {
    return "";
  }
  const length = `${formatCount(days)} ${days === 1 ? "day" : "days"}`;
  if (isPartial) {
    return `Only ${length} of the ${unit}`;
  }
  return unit === "week" && days < 7
    ? `Only ${length}, between OMNY's weeks`
    : "";
}

/** A column with only its top corners rounded. */
function columnPath(x: number, y: number, width: number): string {
  const radius = Math.min(CORNER, width / 2, BASELINE - y);
  return [
    `M${x} ${BASELINE}V${y + radius}`,
    `q0 ${-radius} ${radius} ${-radius}`,
    `H${x + width - radius}`,
    `q${radius} 0 ${radius} ${radius}`,
    `V${BASELINE}Z`,
  ].join("");
}

/** The width of an element in the page, which changes along with it. */
function useWidth() {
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

interface ChartProps {
  readonly measure: Measure;
  readonly unit: TrendUnit;
  readonly points: readonly TrendPoint[];
}

/**
 * A column for each year, month, or week.
 * Pointing at one, tapping it, or moving to it with the arrow keys shows its exact number.
 */
export function Chart({ measure, unit, points }: ChartProps) {
  const { ref, width } = useWidth();
  const [active, setActive] = useState<number | null>(null);
  /** The only column that Tab goes to. The arrow keys go to the others. */
  const [tabStop, setTabStop] = useState(points.length - 1);
  const columns = useRef<(SVGGElement | null)[]>([]);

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

  const values = points.map((point) =>
    point.days === 0 ? null : measure.value(point),
  );
  const ticks = niceTicks(Math.max(0, ...values.map((value) => value ?? 0)));
  const labels = tickLabels(ticks, measure.unit);
  const top = ticks.at(-1) ?? 1;
  const slot = Math.max(0, width - LEFT - RIGHT) / points.length;
  const columnWidth = Math.min(
    MAX_COLUMN_WIDTH,
    Math.max(1, slot - Math.min(2, slot / 3)),
  );
  const yOf = (value: number) => BASELINE - (value / top) * (BASELINE - TOP);
  const middleOf = (i: number) => LEFT + (i + 0.5) * slot;

  const textOf = (point: TrendPoint) =>
    point.days === 0 ? "No data" : measure.text(point);

  function moveTo(event: PointerEvent) {
    const box = ref.current?.getBoundingClientRect();
    if (box && slot > 0) {
      const i = Math.floor((event.clientX - box.left - LEFT) / slot);
      setActive(Math.min(points.length - 1, Math.max(0, i)));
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
      columns.current[
        Math.min(points.length - 1, Math.max(0, target))
      ]?.focus();
    }
  }

  const activePoint = active === null ? undefined : points[active];
  const activeCoverage = activePoint ? coverage(activePoint, unit) : "";
  return (
    <figure class="chart">
      <figcaption>{measure.name}</figcaption>
      <div class="plot" ref={ref}>
        {width > 0 && (
          <svg
            width={width}
            height={BASELINE + (hasMonths(slot, unit) ? 40 : 24)}
            role="group"
            aria-label={`${measure.name} by ${unit}. Use the arrow keys to move between them.`}
            onPointerMove={moveTo}
            onPointerDown={moveTo}
            onPointerLeave={(event) => {
              // A finger leaves as soon as it's lifted, but the number should stay.
              if (event.pointerType === "mouse") {
                setActive(null);
              }
            }}
            onKeyDown={onKeyDown}
          >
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
            {points.map((point, i) => {
              const value = values[i] ?? 0;
              const x = LEFT + i * slot;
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
                  tabIndex={i === Math.min(tabStop, points.length - 1) ? 0 : -1}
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
                  {value > 0 && (
                    <path
                      class={point.isPartial ? "partial" : "full"}
                      d={columnPath(
                        middleOf(i) - columnWidth / 2,
                        // Never too short to see.
                        Math.min(BASELINE - 1, yOf(value)),
                        columnWidth,
                      )}
                    />
                  )}
                  {point.days > 0 && (
                    <line
                      class="baseline"
                      x1={x}
                      x2={x + slot}
                      y1={BASELINE + 0.5}
                      y2={BASELINE + 0.5}
                    />
                  )}
                </g>
              );
            })}
            <XLabels points={points} unit={unit} slot={slot} />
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

/** The months, if there's room, and each year under its first column. */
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
  const showMonths = hasMonths(slot, unit);
  // Several weeks start in the same month.
  const monthStarts = names.flatMap(([, month], i) =>
    month === names[i - 1]?.[1] ? [] : [{ month, i }],
  );
  const starts = names.flatMap(([year], i) =>
    year === names[i - 1]?.[0] ? [] : [{ year, i }],
  );
  return (
    <g aria-hidden="true">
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
      {starts.map(({ year, i }, n) => {
        const end = starts[n + 1]?.i ?? points.length;
        // It would run into the next year's, or off the edge.
        const fits = (end - i) * slot >= MIN_YEAR_WIDTH;
        return (
          <g key={year}>
            {i > 0 && (
              <line
                class="year"
                x1={LEFT + i * slot}
                x2={LEFT + i * slot}
                y1={BASELINE + 1}
                y2={BASELINE + (showMonths ? 36 : 20)}
              />
            )}
            {fits && (
              <text
                class="label start"
                x={LEFT + i * slot + 5}
                y={BASELINE + (showMonths ? 34 : 18)}
              >
                {year}
              </text>
            )}
          </g>
        );
      })}
    </g>
  );
}
