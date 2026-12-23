/** Wrong arguments, so point to the help. */
export class UsageError extends Error {
  override name = "UsageError";
}

/** Something wrong with the files, already described for the user. */
export class InputError extends Error {
  override name = "InputError";
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
