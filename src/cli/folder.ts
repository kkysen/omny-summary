import { readdir, stat } from "node:fs/promises";
import { extname, join, resolve } from "node:path";

import { tripPeriod } from "../core/combine.ts";
import { dateOf } from "../core/time.ts";
import { type Command, parseArguments } from "./command.ts";
import { InputError, messageOf, UsageError } from "./errors.ts";
import type { ExportFile } from "./files.ts";
import {
  baseFolder,
  isMissing,
  makeFolder,
  readSettings,
  saveSettings,
} from "./settings.ts";

export const FOLDER_OPTION = { folder: { type: "string" } } as const;

/** Where the exports are kept: `option` if given, then the saved one, then the default. */
export async function findFolder(option: string | undefined): Promise<string> {
  if (option !== undefined) {
    return resolve(option);
  }
  return (
    (await readSettings()).folder ??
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
  await saveSettings({ ...(await readSettings()), folder });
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
