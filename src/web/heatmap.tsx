import { useState } from "preact/hooks";

import type { ImageText } from "./image-file.ts";
import { Savable } from "./save.tsx";
import { formatCount, formatHour, WEEKDAYS } from "../display/format.ts";

function ridesText(count: number): string {
  return `${formatCount(count)} ${count === 1 ? "ride" : "rides"}`;
}

/** In dark mode, more rides are brighter, not darker. */
export const HOURS_NOTE = "Bluer hours have more rides.";

interface HourHeatmapProps {
  readonly image: ImageText;
  /** For each weekday from Monday, the rides in each hour. */
  readonly counts: readonly (readonly number[])[];
}

/** Darker cells have more rides. Pointing at one or tapping it shows how many, and there's a table too. */
export function HourHeatmap({ counts, image }: HourHeatmapProps) {
  const [active, setActive] = useState<readonly [number, number] | null>(null);
  const max = Math.max(1, ...counts.flat());
  const activeText = active
    ? `${WEEKDAYS[active[0]]} ${formatHour(active[1])}: ${ridesText(counts[active[0]]?.[active[1]] ?? 0)}`
    : "Point at an hour, or tap it, to see how many rides it has.";
  return (
    <>
      <Savable text={image}>
        <div
          class="heatmap"
          // The table below has the same numbers in a form that can be read out.
          aria-hidden="true"
          onPointerLeave={(event) => {
            if (event.pointerType === "mouse") {
              setActive(null);
            }
          }}
        >
          {counts.map((hours, day) => [
            <span key={day} class="day">
              {WEEKDAYS[day]}
            </span>,
            ...hours.map((count, hour) => (
              <span
                key={`${day} ${hour}`}
                class={
                  active?.[0] === day && active[1] === hour
                    ? "cell active"
                    : "cell"
                }
                // Even one ride has to look different from none.
                style={{
                  "--share": count === 0 ? 0 : 0.12 + 0.88 * (count / max),
                }}
                onPointerEnter={() => setActive([day, hour])}
                onPointerDown={() => setActive([day, hour])}
              />
            )),
          ])}
          <span />
          {[0, 6, 12, 18].map((hour) => (
            <span key={hour} class="hour">
              {formatHour(hour)}
            </span>
          ))}
        </div>
      </Savable>
      <p class="heatmap-value" aria-hidden="true">
        {activeText}
      </p>
      <details>
        <summary>All the numbers</summary>
        <div
          class="table"
          role="region"
          aria-label="Rides in each hour"
          tabIndex={0}
        >
          <table class="hours">
            <thead>
              <tr>
                <th scope="col">Hour</th>
                {WEEKDAYS.map((day) => (
                  <th key={day} scope="col" class="right">
                    {day}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: 24 }, (_, hour) => (
                <tr key={hour}>
                  <th scope="row">{formatHour(hour)}</th>
                  {counts.map((hours, day) => (
                    <td key={day} class="right">
                      {formatCount(hours[hour] ?? 0)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </>
  );
}
