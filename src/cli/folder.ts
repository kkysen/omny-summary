import { mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { extname, isAbsolute, join, resolve } from "node:path";

import { tripPeriod } from "../core/combine.ts";
import { dateOf } from "../core/time.ts";
import { type Command, parseArguments } from "./command.ts";
import { InputError, messageOf, UsageError } from "./errors.ts";
import type { ExportFile } from "./files.ts";

export const FOLDER_OPTION = { folder: { type: "string" } } as const;

/** `$XDG_*_HOME`, which has to be absolute, or its default. */
export function baseFolder(variable: string, fallback: string): string {
  const path = Bun.env[variable];
  return path && isAbsolute(path) ? path : join(homedir(), fallback);
}

function settingsPath(): string {
  return join(baseFolder("XDG_CONFIG_HOME", ".config"), "omny/settings.json");
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

async function savedFolder(): Promise<string | null> {
  const path = settingsPath();
  let settings: unknown;
  try {
    settings = await Bun.file(path).json();
  } catch (error) {
    if (isMissing(error)) {
      return null;
    }
    throw new InputError(`${path}: can't be read: ${messageOf(error)}`, {
      cause: error,
    });
  }
  if (
    typeof settings === "object" &&
    settings !== null &&
    "folder" in settings &&
    typeof settings.folder === "string"
  ) {
    return settings.folder;
  }
  throw new InputError(`${path}: has no "folder"`);
}

/** Where the exports are kept: `option` if given, then the saved one, then the default. */
export async function findFolder(option: string | undefined): Promise<string> {
  if (option !== undefined) {
    return resolve(option);
  }
  return (
    (await savedFolder()) ??
    join(baseFolder("XDG_DATA_HOME", ".local/share"), "omny")
  );
}

/** The exports in `folder`, which doesn't have to exist yet. */
export async function listFolder(folder: string): Promise<string[]> {
  let names;
  try {
    names = await readdir(folder);
  } catch (error) {
    if (isMissing(error)) {
      return [];
    }
    throw new InputError(`${folder}: can't be read: ${messageOf(error)}`, {
      cause: error,
    });
  }
  return names
    .filter((name) => /^[^.].*\.(zip|csv)$/i.test(name))
    .sort()
    .map((name) => join(folder, name));
}

/**
 * `trip_history <first> to <last>.zip`, by its trips, or `null` without any.
 * `taken` has the names already used, lowercase, since Windows ignores case.
 */
export function exportName(
  { path, exports }: ExportFile,
  taken: ReadonlySet<string>,
): string | null {
  const period = tripPeriod(exports.flatMap(({ trips }) => trips));
  if (period === null) {
    return null;
  }
  const dates = `${dateOf(period.start)} to ${dateOf(period.end)}`;
  const extension = extname(path).toLowerCase() === ".csv" ? ".csv" : ".zip";
  for (let i = 1; ; i++) {
    const copy = i === 1 ? "" : ` (${i})`;
    const name = `trip_history ${dates}${copy}${extension}`;
    if (!taken.has(name.toLowerCase())) {
      return name;
    }
  }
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

/** Show or change where the exports are kept. It never moves them. */
export const folderCommand: Command = async (args) => {
  const { positionals } = parseArguments(args, {});
  const [path, ...others] = positionals;
  if (others.length > 0) {
    throw new UsageError("omny folder takes only one folder");
  }
  if (path === undefined) {
    return { text: `${await findFolder(undefined)}\n` };
  }

  const folder = resolve(path);
  try {
    if (!(await stat(folder)).isDirectory()) {
      throw new InputError(`${folder}: isn't a folder`);
    }
  } catch (error) {
    if (!isMissing(error)) {
      throw error;
    }
    await makeFolder(folder);
  }
  await makeFolder(join(settingsPath(), ".."));
  await writeWhole(settingsPath(), `${JSON.stringify({ folder }, null, 2)}\n`);
  return { text: `Your exports are now kept in ${folder}\n` };
};

/** The files given, or the ones in the folder. */
export async function findFiles(
  paths: readonly string[],
  folderOption: string | undefined,
): Promise<readonly string[]> {
  if (paths.length > 0) {
    if (folderOption !== undefined) {
      throw new UsageError("--folder can't be used with files");
    }
    return paths;
  }
  const folder = await findFolder(folderOption);
  const found = await listFolder(folder);
  if (found.length === 0) {
    throw new InputError(
      `no exports in ${folder}, so add some with \`omny import <files>\``,
    );
  }
  return found;
}
