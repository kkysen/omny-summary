import { useMemo, useRef, useState } from "preact/hooks";

import { simulateFareCap } from "../core/fare-cap.ts";
import { countByHour } from "../core/ride-times.ts";
import type { Summary } from "../core/summary.ts";
import { trends } from "../core/trends.ts";
import { formatHour, WEEKDAYS } from "../display/format.ts";
import {
  type Measure,
  measuresFor,
  PAID,
  PER_RIDE,
  RIDES,
} from "../display/measures.ts";
import {
  ALL_CHOICES,
  canShowMeasure,
  hidesHalfFares,
  type ImageCap,
  imageCaps,
  type ImageChoices,
  imageDates,
  type ImageFact,
  imageFacts,
  showsMoney,
} from "../display/summary-image.ts";
import type { Address } from "./address.ts";
import { graphTitle, Plot, PLOT_HEIGHT } from "./chart.tsx";
import {
  AUTHOR,
  canShare,
  pngBlob,
  saveFile,
  shareFile,
  SITE,
  svgBlob,
  svgFile,
  useAttempt,
} from "./image-file.ts";
import icon from "./icon.svg";
import type { Graphs } from "./trends-section.tsx";
import { fullView, wholeColumns } from "./zoom.ts";

const WIDTH = 640;
const MARGIN = 28;
const INNER = WIDTH - 2 * MARGIN;
const FACTS_IN_ROW = 4;
const FACT_HEIGHT = 56;
const ROW = 24;
const HEADING = 30;
const GAP = 24;
const LOGO = 56;
const DAY_WIDTH = 34;
const CELL_HEIGHT = 16;

interface PartProps {
  readonly y: number;
}

function Facts({
  y,
  facts,
}: PartProps & { readonly facts: readonly ImageFact[] }) {
  return (
    <>
      {facts.map(({ name, value }, i) => {
        const x = MARGIN + (i % FACTS_IN_ROW) * (INNER / FACTS_IN_ROW);
        const top = y + Math.floor(i / FACTS_IN_ROW) * FACT_HEIGHT;
        return (
          <g key={name}>
            <text class="value" x={x} y={top + 22}>
              {value}
            </text>
            <text x={x} y={top + 40}>
              {name}
            </text>
          </g>
        );
      })}
    </>
  );
}

function Caps({ y, caps }: PartProps & { readonly caps: readonly ImageCap[] }) {
  return (
    <>
      <text class="title" x={MARGIN} y={y + 14}>
        Subway and Bus Rides with Other Fares and Caps
      </text>
      {caps.map(({ name, cost, difference }, i) => {
        const line = y + HEADING + i * ROW + 14;
        return (
          <g key={i}>
            <text class="strong" x={MARGIN} y={line}>
              {name}
            </text>
            {cost !== null && (
              <text class="strong end" x={WIDTH - MARGIN - 150} y={line}>
                {cost}
              </text>
            )}
            <text class="end" x={WIDTH - MARGIN} y={line}>
              {difference}
            </text>
          </g>
        );
      })}
    </>
  );
}

function Hours({
  y,
  counts,
}: PartProps & { readonly counts: readonly (readonly number[])[] }) {
  const max = Math.max(1, ...counts.flat());
  const cell = (INNER - DAY_WIDTH) / 24;
  const left = MARGIN + DAY_WIDTH;
  const top = y + HEADING - 6;
  return (
    <>
      <text class="title" x={MARGIN} y={y + 14}>
        When I Ride
      </text>
      {counts.map((hours, day) => (
        <g key={day}>
          <text x={MARGIN} y={top + day * CELL_HEIGHT + 12}>
            {WEEKDAYS[day]}
          </text>
          {hours.map((count, hour) => {
            const place = {
              x: left + hour * cell,
              y: top + day * CELL_HEIGHT,
              width: cell - 2,
              height: CELL_HEIGHT - 2,
              rx: 2,
            };
            return (
              <g key={hour}>
                <rect class="empty" {...place} />
                {count > 0 && (
                  <rect
                    class="full"
                    {...place}
                    // Even one ride has to look different from none.
                    fill-opacity={0.12 + 0.88 * (count / max)}
                  />
                )}
              </g>
            );
          })}
        </g>
      ))}
      {[0, 6, 12, 18].map((hour) => (
        <text key={hour} x={left + hour * cell} y={top + 7 * CELL_HEIGHT + 14}>
          {formatHour(hour)}
        </text>
      ))}
    </>
  );
}

interface CheckProps {
  readonly name: string;
  readonly checked: boolean;
  readonly disabled?: boolean;
  readonly onChange: (checked: boolean) => void;
}

function Check({ name, checked, disabled = false, onChange }: CheckProps) {
  return (
    <label>
      <input
        type="checkbox"
        checked={checked && !disabled}
        disabled={disabled}
        onChange={({ currentTarget }) => onChange(currentTarget.checked)}
      />{" "}
      {name}
    </label>
  );
}

interface SummaryImageProps {
  readonly summary: Summary;
  readonly address: Address;
  /** As they are on the page. */
  readonly graphs: Graphs;
}

/**
 * An image of the summary to share, which only goes where the user sends it.
 * It never has card or reference numbers, or anything about a single ride.
 */
export function SummaryImage({ summary, address, graphs }: SummaryImageProps) {
  const svg = useRef<SVGSVGElement>(null);
  const [choices, setChoices] = useState<ImageChoices>(ALL_CHOICES);
  const [measures, setMeasures] = useState<ReadonlySet<Measure>>(
    new Set([RIDES, PAID, PER_RIDE]),
  );
  const [hasCaps, setHasCaps] = useState(true);
  const [problem, attempt] = useAttempt();

  const months = useMemo(() => trends(summary, "month"), [summary]);
  const counts = useMemo(() => countByHour(summary.rides), [summary]);
  const results = useMemo(
    () =>
      address.caps.map((cap) =>
        simulateFareCap(summary.allRides, cap, summary.range),
      ),
    [summary, address.caps],
  );

  // Weeks and days show when someone was away.
  const isTooExact =
    !choices.dates && (graphs.unit === "week" || graphs.unit === "day");
  const { unit, points, view, dayNote } = !isTooExact
    ? graphs
    : {
        unit: "month" as const,
        points: months,
        view: fullView(months.length),
        dayNote: null,
      };
  const facts = imageFacts(summary, choices);
  const dates = imageDates(summary, choices);
  const hidesHalf = hidesHalfFares(summary, choices);
  const hasMoney = showsMoney(summary, choices);
  const caps = hasCaps ? imageCaps(summary, choices, results) : [];
  const possible = measuresFor(unit);
  const shown = possible.filter(
    (measure) =>
      measures.has(measure) && canShowMeasure(measure, summary, choices),
  );

  const { start, end } = wholeColumns(view, points.length);
  const hasPartial =
    shown.length > 0 &&
    points
      .slice(start, end)
      .some(({ days, isPartial }) => isPartial && days > 0);

  const notes = [
    ...(hasPartial
      ? [`Lighter columns only have data for part of the ${unit}.`]
      : []),
    ...(shown.length > 0 && dayNote !== null ? [dayNote] : []),
  ];

  let height = MARGIN;
  /** The top of the next part, which is `size` high. */
  const place = (size: number): number => {
    const top = height;
    height += size + GAP;
    return top;
  };
  const headerY = place(44 + notes.length * 18);
  const factsY = place(
    Math.ceil(facts.length / FACTS_IN_ROW) * FACT_HEIGHT - 16,
  );
  const plots = shown.map((measure) => ({
    measure,
    y: place(HEADING + PLOT_HEIGHT - 8),
  }));
  const capsY = caps.length > 0 ? place(HEADING + caps.length * ROW) : null;
  const hoursY = choices.hours ? place(HEADING + 7 * CELL_HEIGHT + 12) : null;
  const footerY = place(4);

  const change = (choice: Partial<ImageChoices>) =>
    setChoices((choices) => ({ ...choices, ...choice }));

  const save = (
    type: "svg" | "png",
    use: (image: Blob, name: string) => Promise<void> | void,
  ) =>
    attempt(async () => {
      if (svg.current) {
        const file = svgFile(svg.current);
        const blob = type === "svg" ? svgBlob(file) : await pngBlob(file);
        await use(blob, `omny-summary.${type}`);
      }
    });

  const alt = [
    `My OMNY Summary, ${dates}`,
    ...facts.map(({ name, value }) => `${value} ${name}`),
    ...shown.map((measure) => graphTitle(measure, unit)),
    ...caps.map(({ name, cost, difference }) =>
      [name, cost, difference]
        .filter((part) => part !== null && part !== "")
        .join(" "),
    ),
    ...(choices.hours ? ["When I Ride"] : []),
  ].join(", ");

  return (
    <section>
      <h2>Share your summary</h2>
      <div class="share">
        <svg
          ref={svg}
          class="image"
          viewBox={`0 0 ${WIDTH} ${height - 4}`}
          role="img"
          aria-label={alt}
        >
          <rect class="background" width={WIDTH} height={height - 4} />
          <text class="heading-text" x={MARGIN} y={headerY + 20}>
            My OMNY Summary
          </text>
          <text x={MARGIN} y={headerY + 42}>
            {dates}
          </text>
          {notes.map((note, i) => (
            <text key={note} x={MARGIN} y={headerY + 60 + i * 18}>
              {note}
            </text>
          ))}
          <image
            href={icon}
            x={WIDTH - MARGIN - LOGO}
            y={headerY}
            width={LOGO}
            height={LOGO}
          />
          <Facts y={factsY} facts={facts} />
          {plots.map(({ measure, y }) => (
            <g key={measure.name}>
              <text class="title" x={MARGIN} y={y + 14}>
                {graphTitle(measure, unit)}
              </text>
              <svg
                x={MARGIN}
                y={y + HEADING - 8}
                width={INNER}
                height={PLOT_HEIGHT}
              >
                <Plot
                  measure={measure}
                  unit={unit}
                  points={points}
                  view={view}
                  width={INNER}
                />
              </svg>
            </g>
          ))}
          {capsY !== null && <Caps y={capsY} caps={caps} />}
          {hoursY !== null && <Hours y={hoursY} counts={counts} />}
          <text x={MARGIN} y={footerY}>
            <tspan class="link" text-decoration="underline">
              {SITE}
            </tspan>{" "}
            {AUTHOR}
          </text>
        </svg>
        <div>
          <p>
            This image is made in your browser, and only goes where you send it.
            It never has your card numbers or single rides. Uncheck anything
            else that you don't want to share.
          </p>
          <fieldset class="checks">
            <legend>Personal details</legend>
            <Check
              name="Dollar amounts"
              checked={hasMoney}
              disabled={hidesHalf}
              onChange={(money) => change({ money })}
            />
            <Check
              name="Exact dates"
              checked={choices.dates}
              onChange={(dates) => change({ dates })}
            />
            <Check
              name="When you ride"
              checked={choices.hours}
              onChange={(hours) => change({ hours })}
            />
            {summary.halfFareRides > 0 && (
              <Check
                name="Fair Fares or Reduced Fare"
                checked={choices.halfFares}
                onChange={(halfFares) => change({ halfFares })}
              />
            )}
          </fieldset>
          <p class="note">
            {hidesHalf
              ? "Dollar amounts and other fares and caps would show that you have half fares, so they're left out too."
              : !hasMoney
                ? "People can still guess about what you paid from how many rides you took."
                : ""}
          </p>
          {isTooExact && (
            <p class="note">
              The graphs are by month, since {graphs.unit}s show when you were
              away.
            </p>
          )}
          <fieldset class="checks">
            <legend>What's on it</legend>
            {possible.map((measure) => (
              <Check
                key={measure.name}
                name={graphTitle(measure, unit)}
                checked={measures.has(measure)}
                disabled={!canShowMeasure(measure, summary, choices)}
                onChange={(checked) => {
                  const others = [...measures].filter(
                    (other) => other !== measure,
                  );
                  setMeasures(new Set(checked ? [...others, measure] : others));
                }}
              />
            ))}
            <Check
              name="Other fares and caps"
              checked={hasCaps}
              disabled={hidesHalf}
              onChange={setHasCaps}
            />
          </fieldset>
          <div class="buttons">
            {canShare() && (
              <button type="button" onClick={() => void save("png", shareFile)}>
                Share it
              </button>
            )}
            <button type="button" onClick={() => void save("png", saveFile)}>
              Save as PNG
            </button>
            <button type="button" onClick={() => void save("svg", saveFile)}>
              Save as SVG
            </button>
          </div>
          {problem !== "" && (
            <p class="problem" role="alert">
              {problem}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
