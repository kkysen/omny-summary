import type { ComponentChildren } from "preact";

import type { ImageText } from "./image-file.ts";
import { Savable } from "./save.tsx";

export interface Column {
  readonly header?: string;
  readonly align?: "right";
}

export interface Row {
  /** One for each column. */
  readonly cells: readonly ComponentChildren[];
  /** How long to draw the row's bar, compared to the others in the table. */
  readonly bar?: number;
}

/** For the rows with a `*`. */
export const PARTIAL_NOTE = "* Only some of its days have data.";
export const PARTIAL_DAY_NOTE = "* Only part of it has data.";

interface TableProps {
  /** What it's about, for screen readers. */
  readonly label: string;
  readonly columns: readonly Column[];
  readonly rows: readonly Row[];
  /** For an image of it, if it can be saved as one. */
  readonly image?: ImageText;
}

/** The first cell of each row is its header. */
export function Table({ label, columns, rows, image }: TableProps) {
  const hasHeaders = columns.some(({ header }) => header);
  const hasBars = rows.some(({ bar }) => bar !== undefined);
  const maxBar = Math.max(...rows.map(({ bar }) => bar ?? 0));
  const alignOf = (i: number) =>
    columns[i]?.align === "right" ? "right" : undefined;
  const table = (
    // A wide table scrolls on its own, which has to work with a keyboard too.
    <div class="table" role="region" aria-label={label} tabIndex={0}>
      <table>
        {hasHeaders && (
          <thead>
            <tr>
              {columns.map(({ header }, i) =>
                header ? (
                  <th key={i} scope="col" class={alignOf(i)}>
                    {header}
                  </th>
                ) : (
                  <td key={i} />
                ),
              )}
              {hasBars && <td class="bar" />}
            </tr>
          </thead>
        )}
        <tbody>
          {rows.map(({ cells: [first, ...others], bar }, row) => (
            <tr key={row}>
              <th scope="row" class={alignOf(0)}>
                {first}
              </th>
              {others.map((cell, i) => (
                <td key={i} class={alignOf(i + 1)}>
                  {cell}
                </td>
              ))}
              {hasBars && (
                <td class="bar" aria-hidden="true">
                  {bar !== undefined && bar > 0 && (
                    <div style={{ width: `${(bar / maxBar) * 100}%` }} />
                  )}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
  return image ? <Savable text={image}>{table}</Savable> : table;
}
