import { parseArgs, type ParseArgsOptionsConfig } from "node:util";

import { UsageError } from "./errors.ts";
import type { Output } from "./layout.ts";

export interface Result {
  readonly text: string;
  /** What went wrong, if only some of it did. */
  readonly problems?: readonly string[];
}

export type Command = (args: string[], output: Output) => Promise<Result>;

export function parseArguments<T extends ParseArgsOptionsConfig>(
  args: string[],
  options: T,
) {
  try {
    return parseArgs({ args, allowPositionals: true, options });
  } catch (error) {
    // `parseArgs` throws a `TypeError` for unknown options and missing values.
    if (error instanceof TypeError) {
      throw new UsageError(error.message, { cause: error });
    }
    throw error;
  }
}
