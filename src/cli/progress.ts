import type { Piece } from "../core/download.ts";
import { addDays } from "../core/time.ts";
import { formatCount, formatDate } from "../display/format.ts";
import { bar, Layout, type Output, type Style } from "./layout.ts";

export type PieceState =
  | { readonly kind: "waiting" }
  | { readonly kind: "downloading" }
  | { readonly kind: "signing-in" }
  | {
      readonly kind: "retrying";
      readonly reason: string;
      /** In milliseconds since 1970. */
      readonly at: number;
    }
  | { readonly kind: "done"; readonly trips: number; readonly added: number }
  | { readonly kind: "empty" }
  | { readonly kind: "failed"; readonly reason: string };

export type ReportState = (piece: Piece, state: PieceState) => void;

const BAR_WIDTH = 30;
const SPINNER = [..."⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏"];
const SPINNER_MS = 100;
interface Item {
  readonly piece: Piece;
  state: PieceState;
  /** When its first try started. */
  started: number | null;
  /** How long it took, once it's finished. */
  took: number | null;
}

export function formatPiece({ from, until }: Piece): string {
  return `${formatDate(from)} to ${formatDate(addDays(until, -1))}`;
}

function formatSeconds(ms: number): string {
  const seconds = Math.round(ms / 1000);
  return seconds < 60
    ? `${seconds}s`
    : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

function isFinished({ kind }: PieceState): boolean {
  return kind === "done" || kind === "empty" || kind === "failed";
}

function describe(state: PieceState, now: number): string {
  switch (state.kind) {
    case "waiting":
      return "waiting";
    case "downloading":
      return "downloading";
    case "signing-in":
      return "waiting for you to sign in";
    case "retrying": {
      const seconds = Math.max(0, Math.ceil((state.at - now) / 1000));
      return `retrying in ${seconds}s: ${state.reason}`;
    }
    case "done": {
      const trips = state.trips === 1 ? "trip" : "trips";
      return `${formatCount(state.trips)} ${trips}, ${formatCount(state.added)} new`;
    }
    case "empty":
      return "no trips";
    case "failed":
      return `failed: ${state.reason}`;
  }
}

/**
 * Shows how each piece is going.
 * In a terminal, it's redrawn in place. Otherwise, each change is a new line.
 */
export class Progress {
  private readonly items: Item[];
  private readonly layout: Layout;
  private timer: Timer | null = null;
  private linesDrawn = 0;
  private frame = 0;

  constructor(
    pieces: readonly Piece[],
    /** How to sign in, once it's needed. */
    private readonly signInHelp: string,
    /** What to know the whole time. */
    private readonly note: string | null,
    private readonly output: Output,
    private readonly write: (text: string) => void,
    private readonly now: () => number = Date.now,
  ) {
    this.items = pieces.map((piece) => ({
      piece,
      state: { kind: "waiting" },
      started: null,
      took: null,
    }));
    this.layout = new Layout(output);
  }

  start(): void {
    if (this.output.width === null) {
      if (this.note !== null) {
        this.write(`${this.note}\n`);
      }
      return;
    }
    // Hide the cursor, which would jump around.
    this.write("\x1b[?25l");
    this.draw();
    this.timer = setInterval(() => {
      this.frame++;
      this.draw();
    }, SPINNER_MS);
  }

  /** Leave what's drawn, and give the terminal back. */
  stop(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
      this.draw();
      this.write("\x1b[?25h");
    }
  }

  readonly report: ReportState = (piece, state) => {
    const item = this.items.find((item) => item.piece === piece);
    if (!item) {
      throw new RangeError(`not one of the pieces: ${formatPiece(piece)}`);
    }
    item.state = state;
    if (state.kind === "downloading") {
      item.started ??= this.now();
    } else if (state.kind === "signing-in") {
      // How long the user takes isn't how long the download does.
      item.started = null;
    }
    if (isFinished(state) && item.started !== null) {
      item.took = this.now() - item.started;
    }
    if (this.output.width !== null) {
      this.draw();
    } else if (state.kind === "signing-in") {
      this.write(`${this.signInHelp}\n`);
    } else {
      this.write(
        `${formatPiece(piece)}: ${describe(state, this.now())}${this.time(item)}\n`,
      );
    }
  };

  private time({ state, started, took }: Item): string {
    if (took !== null) {
      return ` (${formatSeconds(took)})`;
    }
    return state.kind === "downloading" && started !== null
      ? ` (${formatSeconds(this.now() - started)})`
      : "";
  }

  lines(): string[] {
    const finished = this.items.filter(({ state }) => isFinished(state)).length;
    const total = this.items.length;
    const done = bar(finished, total, BAR_WIDTH);
    const rest = "░".repeat(Math.max(0, BAR_WIDTH - Bun.stringWidth(done)));
    const width = Math.max(
      ...this.items.map(({ piece }) => formatPiece(piece).length),
    );
    const isSigningIn = this.items.some(
      ({ state }) => state.kind === "signing-in",
    );
    return [
      this.layout.style("bold", "Downloading from OMNY"),
      `  ${this.layout.style("cyan", done)}${this.layout.style("dim", rest)}  ${finished} of ${total}`,
      "",
      ...this.items.map((item) => {
        const { style, symbol } = this.symbol(item.state);
        const text = `${formatPiece(item.piece).padEnd(width)}  ${describe(item.state, this.now())}${this.time(item)}`;
        return `  ${this.layout.style(style, symbol)} ${item.state.kind === "waiting" ? this.layout.style("dim", text) : text}`;
      }),
      ...(this.note === null ? [] : ["", ...this.layout.note(this.note)]),
      ...(isSigningIn ? ["", ...this.layout.note(this.signInHelp)] : []),
    ];
  }

  private symbol({ kind }: PieceState): { style: Style; symbol: string } {
    switch (kind) {
      case "waiting":
        return { style: "dim", symbol: "·" };
      case "downloading":
      case "signing-in":
      case "retrying":
        return {
          style: "cyan",
          symbol: SPINNER[this.frame % SPINNER.length] ?? "",
        };
      case "done":
      case "empty":
        return { style: "green", symbol: "✓" };
      case "failed":
        return { style: "red", symbol: "✗" };
    }
  }

  private draw(): void {
    const { width } = this.output;
    if (width === null) {
      return;
    }
    // A line that wrapped would make it move up too few lines the next time.
    const lines = this.lines().map((line) =>
      Bun.stringWidth(line) > width
        ? Bun.sliceAnsi(line, 0, width - 1) + "…"
        : line,
    );
    const up = this.linesDrawn > 0 ? `\x1b[${this.linesDrawn}A` : "";
    this.write(`${up}\r\x1b[J${lines.join("\n")}\n`);
    this.linesDrawn = lines.length;
  }
}
