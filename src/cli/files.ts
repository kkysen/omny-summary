import { type Export, ExportError, readExports } from "../core/export.ts";
import { InputError, messageOf } from "./errors.ts";

/** A file with one or more exports in it. */
export interface ExportFile {
  readonly path: string;
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly exports: readonly Export[];
}

async function readFile(path: string): Promise<ExportFile> {
  let bytes;
  try {
    bytes = await Bun.file(path).bytes();
  } catch (error) {
    throw new ExportError(path, `can't be read: ${messageOf(error)}`, {
      cause: error,
    });
  }
  return { path, bytes, exports: await readExports(path, bytes) };
}

/** Read every file, even if some are bad. */
export async function tryReadFiles(
  paths: readonly string[],
): Promise<{ files: ExportFile[]; problems: string[] }> {
  const files: ExportFile[] = [];
  const problems: string[] = [];
  for (const result of await Promise.allSettled(paths.map(readFile))) {
    if (result.status === "fulfilled") {
      files.push(result.value);
    } else if (result.reason instanceof ExportError) {
      problems.push(result.reason.message);
    } else {
      throw result.reason;
    }
  }
  return { files, problems };
}

/** Read every file before failing, so all of the bad ones are listed at once. */
export async function readFiles(
  paths: readonly string[],
): Promise<ExportFile[]> {
  const { files, problems } = await tryReadFiles(paths);
  if (problems.length > 0) {
    throw new InputError(problems.join("\n"));
  }
  return files;
}
