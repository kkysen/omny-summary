export interface CsvRow {
  /** The line it starts on, counting from 1. */
  readonly line: number;
  readonly fields: readonly string[];
}

/** Parse a `.csv`, which can have quoted fields. Blank lines are skipped. */
export function parseCsv(text: string): CsvRow[] {
  const rows: CsvRow[] = [];
  let fields: string[] = [];
  let line = 1;
  let rowLine = 1;
  // A field, quoted or not, and what ends it.
  const pattern = /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n|\n|\r|$)/y;

  while (pattern.lastIndex < text.length || fields.length > 0) {
    const match = pattern.exec(text);
    if (!match) {
      throw new SyntaxError(`line ${line} has a misplaced quote`);
    }
    const [whole, quoted, plain, end] = match;
    fields.push(quoted?.replaceAll('""', '"') ?? plain ?? "");
    line += whole.match(/\r\n|\n|\r/g)?.length ?? 0;
    if (end !== ",") {
      if (fields.length > 1 || fields[0] !== "") {
        rows.push({ line: rowLine, fields });
      }
      fields = [];
      rowLine = line;
    }
  }
  return rows;
}
