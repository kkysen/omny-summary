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

const INDENT = "  ";
const GAP = "  ";
const MIN_BAR_WIDTH = 8;
const MAX_BAR_WIDTH = 40;
/** By how many eighths are filled. */
const PARTIAL_BLOCKS = ["", "▏", "▎", "▍", "▌", "▋", "▊", "▉"];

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

function sumWidths(widths: readonly number[]): number {
  return widths.reduce((total, width) => total + width, 0);
}

export class Layout {
  constructor(private readonly output: Output) {}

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
