import { basename, join } from "node:path";

import { combineTrips, ReferenceConflictError } from "../core/combine.ts";
import { type Command, parseArguments } from "./command.ts";
import { UsageError } from "./errors.ts";
import { type ExportFile, readFiles, tryReadFiles } from "./files.ts";
import { exportName, findFolder, FOLDER_OPTION, listFolder } from "./folder.ts";
import { makeFolder, writeWhole } from "./settings.ts";
import { formatCount } from "../display/format.ts";
import { Layout } from "./layout.ts";

/** What's in a file, without where it came from. */
function contentsOf({ exports }: ExportFile): string {
  return JSON.stringify(
    exports.map(({ trips, requested }) => ({ trips, requested })),
  );
}

/** Copy exports into the folder under names from their dates. The originals never change. */
export const importCommand: Command = async (args, output) => {
  const { values, positionals } = parseArguments(args, FOLDER_OPTION);
  if (positionals.length === 0) {
    throw new UsageError("missing files to import");
  }
  const folder = await findFolder(values.folder);
  const kept = await readFiles(await listFolder(folder));
  const { files, problems } = await tryReadFiles(positionals);

  const byContents = new Map(
    kept.map((file) => [contentsOf(file), basename(file.path)]),
  );
  const names = new Set(kept.map(({ path }) => basename(path).toLowerCase()));
  const exports = kept.flatMap((file) => file.exports);
  const rows: { cells: string[] }[] = [];
  let imported = 0;

  await makeFolder(folder);
  for (const file of files) {
    const from = basename(file.path);
    const contents = contentsOf(file);
    const same = byContents.get(contents);
    if (same !== undefined) {
      rows.push({ cells: [from, "already there", same] });
      continue;
    }
    const name = exportName(file, names);
    if (name === null) {
      rows.push({ cells: [from, "skipped", "it has no trips"] });
      continue;
    }
    try {
      // Otherwise, one bad export would stop every later command.
      combineTrips([...exports, ...file.exports]);
    } catch (error) {
      if (error instanceof ReferenceConflictError) {
        problems.push(
          `${file.path}: doesn't match the exports already there: ${error.message}`,
        );
        continue;
      }
      throw error;
    }
    await writeWhole(join(folder, name), file.bytes);
    byContents.set(contents, name);
    names.add(name.toLowerCase());
    exports.push(...file.exports);
    rows.push({ cells: [from, "imported", name] });
    imported++;
  }

  const layout = new Layout(output);
  const files_ = imported === 1 ? "file" : "files";
  const text =
    rows.length === 0
      ? ""
      : layout.section(
          `Imported ${formatCount(imported)} ${files_} to ${folder}`,
          layout.table([{}, {}, {}], rows),
        );
  return { text, problems };
};
