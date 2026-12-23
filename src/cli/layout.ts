import { styleText } from "node:util";

/** What the output can look like where it's going. */
export interface Output {
  /** In columns, or `null` if it isn't a terminal, so lines can be any length. */
  readonly width: number | null;
  readonly color: boolean;
}

/**
 * Only the terminal's own colors, which its theme makes readable on its background.
 * Plain white, black, and yellow are left out since they often aren't.
 */
export type Style = "bold" | "dim" | "red" | "green" | "cyan";

export interface Column {
  readonly header?: string;
  readonly align?: "right";
}

export interface Row {
  /** One for each column. They can be styled. */
  readonly cells: readonly string[];
  /** How long to draw the row's bar, compared to the others in the table. */
  readonly bar?: number;
}

export interface ChartColumn {
  /** `null` if there's nothing to show, which isn't the same as 0. */
  readonly value: number | null;
  /** How much of it there's data for, shown by the line under it. */
  readonly coverage: "full" | "partial" | "none";
  /** Under the column, if they're wide enough. */
  readonly label: string;
  /** Under the first of the columns next to each other that share it. */
  readonly group: string;
}

export interface HeatmapRow {
  readonly label: string;
  /** One for each hour. */
  readonly values: readonly number[];
}

export interface CalendarRow {
  readonly label: string;
  /** One for each week. `null` is a day without data. */
  readonly values: readonly (number | null)[];
}

/** From the fewest to the most. */
const SHADES = ["░", "▒", "▓", "█"];

const INDENT = "  ";
const GAP = "  ";
const MIN_BAR_WIDTH = 8;
const MAX_BAR_WIDTH = 40;
/** By how many eighths are filled. */
const PARTIAL_BLOCKS = ["", "▏", "▎", "▍", "▌", "▋", "▊", "▉"];

const CHART_HEIGHT = 5;
/** Enough for `$1,234.56` beside a chart. */
const CHART_LABEL_WIDTH = 9;
/** Wide enough for a label like `Jan`, and a space after it. */
const MAX_CHART_COLUMN_WIDTH = 4;
const PARTIAL_COLUMN_BLOCKS = [" ", "▁", "▂", "▃", "▄", "▅", "▆", "▇"];
const AXIS = { full: "─", partial: "┄", none: " " } as const;

/** `value / max` of `width` columns, to the nearest eighth of one, but never blank if there's any. */
export function bar(value: number, max: number, width: number): string {
  if (!(value > 0 && max > 0 && width > 0)) {
    return "";
  }
  const eighths = Math.max(1, Math.round((value / max) * width * 8));
  return "█".repeat(Math.floor(eighths / 8)) + PARTIAL_BLOCKS[eighths % 8];
}

function pad(text: string, width: number, align?: "right"): string {
  const padding = " ".repeat(Math.max(0, width - Bun.stringWidth(text)));
  return align === "right" ? padding + text : text + padding;
}

function shade(value: number, max: number, width = 1): string {
  return value === 0
    ? "·".padEnd(width)
    : (SHADES[Math.ceil((value / max) * SHADES.length) - 1] ?? "").repeat(
        width,
      );
}

function sumWidths(widths: readonly number[]): number {
  return widths.reduce((total, width) => total + width, 0);
}

/** Each group's name under its first column, unless the next one would cover it. */
function groupLabels(columns: readonly ChartColumn[], width: number): string {
  const starts = columns.flatMap(({ group }, i) =>
    group === columns[i - 1]?.group ? [] : [{ group, at: i * width }],
  );
  let text = "";
  for (const [i, { group, at }] of starts.entries()) {
    const next = starts[i + 1]?.at ?? Infinity;
    if (at + group.length < next) {
      text = text.padEnd(at) + group;
    }
  }
  return text;
}

export class Layout {
  constructor(private readonly output: Output) {}

  /** If it's a terminal, where bars and charts can be drawn. */
  get hasBars(): boolean {
    return this.output.width !== null;
  }

  /** The columns left for a chart, after its labels. */
  private get chartWidth(): number {
    const { width } = this.output;
    return Math.max(
      0,
      (width ?? 0) - INDENT.length - CHART_LABEL_WIDTH - GAP.length,
    );
  }

  /** As many of the last `items` as a chart has room for. */
  lastThatFit<T>(items: readonly T[]): readonly T[] {
    return this.hasBars
      ? items.slice(Math.max(0, items.length - this.chartWidth))
      : items;
  }

  /**
   * A column for each value, from 0 to `maxLabel`, the highest one.
   * There has to be room for them, so use `lastThatFit` first.
   */
  columnChart(
    title: string,
    maxLabel: string,
    columns: readonly ChartColumn[],
  ): string[] {
    const width = Math.min(
      MAX_CHART_COLUMN_WIDTH,
      Math.floor(this.chartWidth / columns.length),
    );
    const max = Math.max(...columns.map(({ value }) => value ?? 0));
    const eighths = columns.map(({ value }) =>
      value !== null && value > 0
        ? Math.max(1, Math.round((value / max) * CHART_HEIGHT * 8))
        : 0,
    );
    // Leave a space between columns once there's room for it.
    const cell = (char: string) =>
      char.repeat(Math.max(1, width - 1)).padEnd(width);
    const line = (label: string, text: string) =>
      (INDENT + pad(label, CHART_LABEL_WIDTH, "right") + GAP + text).trimEnd();

    const rows = Array.from({ length: CHART_HEIGHT }, (_, i) => {
      const below = (CHART_HEIGHT - 1 - i) * 8;
      const text = eighths
        .map((height) =>
          cell(
            height - below >= 8
              ? "█"
              : (PARTIAL_COLUMN_BLOCKS[Math.max(0, height - below)] ?? ""),
          ),
        )
        .join("");
      return line(i === 0 ? maxLabel : "", this.style("cyan", text.trimEnd()));
    });
    const axis = columns
      .map(({ coverage }) => AXIS[coverage].repeat(width))
      .join("");
    const labels = columns.map(({ label }) => label.padEnd(width)).join("");
    return [
      INDENT + title,
      ...rows,
      line("0", this.style("dim", axis)),
      ...(width === MAX_CHART_COLUMN_WIDTH
        ? [this.style("dim", line("", labels))]
        : []),
      this.style("dim", line("", groupLabels(columns, width))),
    ];
  }

  /**
   * A shaded cell for each hour of each row, and how many the darkest means,
   * or a table of the numbers if it isn't a terminal.
   */
  heatmap(rows: readonly HeatmapRow[], hourName: (hour: number) => string) {
    const width = this.output.width;
    if (width === null) {
      return this.table(
        [
          { header: "Hour" },
          ...rows.map(({ label }) => ({
            header: label,
            align: "right" as const,
          })),
        ],
        Array.from({ length: 24 }, (_, hour) => ({
          cells: [
            hourName(hour),
            ...rows.map(({ values }) => String(values[hour] ?? 0)),
          ],
        })),
      );
    }
    const labelWidth = Math.max(...rows.map(({ label }) => label.length));
    const left = INDENT.length + labelWidth + GAP.length;
    const cellWidth = left + 24 * 2 <= width ? 2 : 1;
    const max = Math.max(1, ...rows.flatMap(({ values }) => values));
    // Every 6 hours, which is as many as always fit.
    const axis = [0, 6, 12, 18]
      .map((hour) => hourName(hour).padEnd(6 * cellWidth))
      .join("");
    return [
      this.style("dim", (" ".repeat(left) + axis).trimEnd()),
      ...rows.map(
        ({ label, values }) =>
          INDENT +
          pad(label, labelWidth) +
          GAP +
          this.style(
            "cyan",
            values
              .map((value) => shade(value, max, cellWidth))
              .join("")
              .trimEnd(),
          ),
      ),
    ];
  }

  /**
   * A shaded cell for each week of each row, where `null` is one without data.
   * If they don't fit next to each other, the later ones are below. Only for a terminal.
   */
  calendar(
    rows: readonly CalendarRow[],
    labels: readonly { readonly text: string; readonly at: number }[],
  ): string[] {
    const labelWidth = Math.max(...rows.map(({ label }) => label.length));
    const left = INDENT.length + labelWidth + GAP.length;
    const weeks = Math.max(...rows.map(({ values }) => values.length));
    const max = Math.max(
      1,
      ...rows.flatMap(({ values }) => values.map((value) => value ?? 0)),
    );
    const room = Math.max(1, (this.output.width ?? Infinity) - left);
    // Parts of the same size look better than a full one and what's left of it.
    const perPart = Math.ceil(weeks / Math.ceil(weeks / room));
    const lines: string[] = [];
    for (let start = 0; start < weeks; start += perPart) {
      let axis = "";
      for (const { text, at } of labels) {
        const column = at - start;
        const isInPart = column >= 0 && column + text.length <= perPart;
        if (isInPart && (axis === "" || column > axis.length)) {
          axis = axis.padEnd(column) + text;
        }
      }
      lines.push(
        ...(start > 0 ? [""] : []),
        this.style("dim", " ".repeat(left) + axis),
        ...rows.map(({ label, values }) => {
          const cells = values
            .slice(start, start + perPart)
            .map((value) => (value === null ? " " : shade(value, max)));
          return (
            INDENT +
            pad(label, labelWidth) +
            GAP +
            this.style("cyan", cells.join("").trimEnd())
          ).trimEnd();
        }),
      );
    }
    return lines;
  }

  style(style: Style, text: string): string {
    // `styleText` would decide on its own whether to use color.
    return this.output.color && text !== ""
      ? styleText(style, text, { validateStream: false })
      : text;
  }

  section(title: string, ...blocks: readonly (readonly string[])[]): string {
    const lines = blocks
      .filter((block) => block.length > 0)
      .flatMap((block, i) => (i === 0 ? block : ["", ...block]));
    return `${[this.style("bold", title), ...lines].join("\n")}\n`;
  }

  /** A sentence, wrapped to fit. */
  note(text: string): string[] {
    return this.wrap(text).map((line) => INDENT + this.style("dim", line));
  }

  /**
   * Aligned columns, then bars if there's room for them in a terminal.
   * If the columns don't fit, each cell gets its own line instead.
   */
  table(columns: readonly Column[], rows: readonly Row[]): string[] {
    const headers = columns.map(({ header }) => header ?? "");
    const hasHeaders = headers.some((header) => header !== "");
    const widths = columns.map((_, i) =>
      Math.max(
        ...[headers, ...rows.map(({ cells }) => cells)].map((cells) =>
          Bun.stringWidth(cells[i] ?? ""),
        ),
      ),
    );
    const width =
      INDENT.length + sumWidths(widths) + GAP.length * (widths.length - 1);
    const available = this.output.width;
    if (available !== null && width > available) {
      return this.stacked(headers, rows);
    }

    const barSpace = (available ?? 0) - width - GAP.length;
    const barWidth =
      barSpace < MIN_BAR_WIDTH ? 0 : Math.min(barSpace, MAX_BAR_WIDTH);
    const maxBar = Math.max(...rows.map((row) => row.bar ?? 0));
    const line = (cells: readonly string[], end = "") =>
      (
        INDENT +
        [
          ...cells.map((cell, i) =>
            pad(cell, widths[i] ?? 0, columns[i]?.align),
          ),
          end,
        ].join(GAP)
      ).trimEnd();

    return [
      ...(hasHeaders ? [this.style("dim", line(headers))] : []),
      ...rows.map((row) =>
        line(
          row.cells,
          this.style("cyan", bar(row.bar ?? 0, maxBar, barWidth)),
        ),
      ),
    ];
  }

  /** The first cell of each row, then the others under it with their headers. */
  private stacked(headers: readonly string[], rows: readonly Row[]): string[] {
    return rows.flatMap(({ cells: [first = "", ...others] }) => [
      ...this.wrap(first).map((line) => INDENT + line),
      ...others.flatMap((cell, i) => {
        const header = headers[i + 1] ?? "";
        const text = header === "" ? cell : `${header}: ${cell}`;
        return cell === ""
          ? []
          : this.wrap(text, 2).map((line) => INDENT.repeat(2) + line);
      }),
    ]);
  }

  private wrap(text: string, indents = 1): string[] {
    const { width } = this.output;
    if (width === null) {
      return [text];
    }
    const columns = Math.max(1, width - INDENT.length * indents);
    return Bun.wrapAnsi(text, columns).split("\n");
  }
}
