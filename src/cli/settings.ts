import { mkdir, rename, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

import { InputError, messageOf } from "./errors.ts";

/** What's used from now on, until it's changed. */
export interface Settings {
  /** Where the exports are kept, or `null` for the default. */
  readonly folder: string | null;
  /** The whole numbers of the cards to leave out. Only show the ends of them. */
  readonly excludedCards: readonly string[];
}

/** `$XDG_*_HOME`, which has to be absolute, or its default. */
export function baseFolder(variable: string, fallback: string): string {
  const path = Bun.env[variable];
  return path && isAbsolute(path) ? path : join(homedir(), fallback);
}

function settingsPath(): string {
  return join(baseFolder("XDG_CONFIG_HOME", ".config"), "omny/settings.json");
}

export function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

export async function readSettings(): Promise<Settings> {
  const path = settingsPath();
  let settings: unknown;
  try {
    settings = await Bun.file(path).json();
  } catch (error) {
    if (isMissing(error)) {
      return { folder: null, excludedCards: [] };
    }
    throw new InputError(`${path}: can't be read: ${messageOf(error)}`, {
      cause: error,
    });
  }
  if (typeof settings !== "object" || settings === null) {
    throw new InputError(`${path}: isn't an object`);
  }
  const folder = "folder" in settings ? settings.folder : null;
  if (folder !== null && typeof folder !== "string") {
    throw new InputError(`${path}: "folder" isn't a path`);
  }
  const cards: unknown =
    "excludedCards" in settings ? settings.excludedCards : [];
  // Ignoring a mistake here would count someone else's rides.
  if (
    !Array.isArray(cards) ||
    !cards.every((card): card is string => typeof card === "string")
  ) {
    throw new InputError(`${path}: "excludedCards" isn't a list of cards`);
  }
  return { folder, excludedCards: cards };
}

export async function saveSettings(settings: Settings): Promise<void> {
  const path = settingsPath();
  await makeFolder(join(path, ".."));
  await writeWhole(path, `${JSON.stringify(settings, null, 2)}\n`);
}

/** Write under a temporary name first, so a partial file never looks finished. */
export async function writeWhole(
  path: string,
  contents: string | Uint8Array<ArrayBuffer>,
): Promise<void> {
  const temporary = `${path}.${process.pid}.tmp`;
  try {
    await Bun.write(temporary, contents);
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true });
    throw new InputError(`${path}: can't be written: ${messageOf(error)}`, {
      cause: error,
    });
  }
}

export async function makeFolder(folder: string): Promise<void> {
  try {
    await mkdir(folder, { recursive: true });
  } catch (error) {
    throw new InputError(`${folder}: can't be made: ${messageOf(error)}`, {
      cause: error,
    });
  }
}
