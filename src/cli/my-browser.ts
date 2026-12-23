import { readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

import { findBrowser, IS_WSL, outputOf } from "./browser.ts";
import { InputError, messageOf } from "./errors.ts";
import type { Reply, Site } from "./omny-site.ts";

/** OMNY's name for exports, and what browsers call another one, like `trip_history (1).zip`. */
const EXPORT_NAME = /^trip_history.*\.zip$/i;
/** It can take almost a minute for a year, and there's no way to see that it failed. */
const TIMEOUT = 2 * 60 * 1000;
const POLL = 500;

/**
 * Downloads with the user's normal browser, which nothing controls.
 * All it can see is whether a file arrived in the downloads folder.
 */
export class MyBrowser implements Site {
  readonly signInHelp = "";
  readonly note =
    "These are opening in your normal browser. If it shows OMNY's sign-in page, sign in, and wait for the next try.";

  private readonly usedHashes = new Set<string>();

  private constructor(
    private readonly downloads: string,
    private readonly open: (url: string) => void,
    /** The files that were already there or have been used, by name and when they changed. */
    private readonly used: Set<string>,
    private readonly timeout: number,
  ) {}

  static async start(
    downloads: string,
    open: (url: string) => void,
    timeout = TIMEOUT,
  ): Promise<MyBrowser> {
    const files = await listExports(downloads);
    return new MyBrowser(
      downloads,
      open,
      new Set(files.map(({ key }) => key)),
      timeout,
    );
  }

  async download(url: string): Promise<Reply> {
    this.open(url);
    const deadline = Date.now() + this.timeout;
    while (Date.now() < deadline) {
      await Bun.sleep(Math.min(POLL, this.timeout / 4));
      // One that arrives after its try timed out is still used by the next one.
      for (const { key, path, size } of await listExports(this.downloads)) {
        // Firefox makes an empty file first.
        if (size > 0 && !this.used.has(key)) {
          this.used.add(key);
          const bytes = await Bun.file(path).bytes();
          const hash = Bun.SHA256.hash(bytes, "hex");
          // Chrome can change a file's time after it's done, so it looks like a new one.
          if (!this.usedHashes.has(hash)) {
            this.usedHashes.add(hash);
            return { kind: "file", bytes };
          }
        }
      }
    }
    return {
      kind: "failed",
      reason: `no file arrived in ${this.downloads}`,
      canRetry: true,
    };
  }

  waitForSignIn(): Promise<void> {
    throw new Error("it can't tell if the user is signed in");
  }

  close(): Promise<void> {
    return Promise.resolve();
  }
}

async function listExports(folder: string) {
  try {
    const names = (await readdir(folder)).filter((name) =>
      EXPORT_NAME.test(name),
    );
    return await Promise.all(
      names.map(async (name) => {
        const path = join(folder, name);
        const { mtimeMs, size } = await stat(path);
        return { path, size, key: `${name} ${mtimeMs} ${size}` };
      }),
    );
  } catch (error) {
    throw new InputError(`${folder}: can't be read: ${messageOf(error)}`, {
      cause: error,
    });
  }
}

const WINDOWS_DOWNLOADS =
  "(New-Object -ComObject Shell.Application).Namespace('shell:Downloads').Self.Path";

async function downloadsFolder(): Promise<string> {
  if (IS_WSL || process.platform === "win32") {
    const folder = await outputOf([
      "powershell.exe",
      "-NoProfile",
      "-Command",
      WINDOWS_DOWNLOADS,
    ]);
    return IS_WSL ? await outputOf(["wslpath", "-u", folder]) : folder;
  }
  return process.platform === "linux" && Bun.which("xdg-user-dir") !== null
    ? await outputOf(["xdg-user-dir", "DOWNLOAD"])
    : join(homedir(), "Downloads");
}

function defaultBrowser(): string[] {
  if (IS_WSL || process.platform === "win32") {
    return ["rundll32.exe", "url.dll,FileProtocolHandler"];
  }
  return [process.platform === "darwin" ? "open" : "xdg-open"];
}

/** Use the browser at `path`, or the default one. */
export async function openMyBrowser(path: string | undefined): Promise<Site> {
  const command =
    path === undefined ? defaultBrowser() : [await findBrowser(path)];
  return MyBrowser.start(await downloadsFolder(), (url) => {
    try {
      Bun.spawn([...command, url], {
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
        detached: true,
      }).unref();
    } catch (error) {
      throw new InputError(
        `Can't open your browser with \`${command.join(" ")}\`: ${messageOf(error)}`,
        { cause: error },
      );
    }
  });
}
