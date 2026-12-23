import { mkdir, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

import { InputError, messageOf } from "./errors.ts";
import { baseFolder } from "./settings.ts";

/** The browser was closed, or stopped responding, so nothing more can be done in it. */
export class BrowserClosedError extends Error {
  override name = "BrowserClosedError";
}

/** The browser couldn't do something, but it's still open. */
export class BrowserError extends Error {
  override name = "BrowserError";
}

export interface Page {
  readonly id: string;
  readonly url: string;
}

interface Pending {
  readonly session: string | undefined;
  readonly resolve: (result: unknown) => void;
  readonly reject: (error: Error) => void;
}

const START_TIMEOUT = 30_000;
const CONNECT_TIMEOUT = 5_000;
const CLOSE_TIMEOUT = 20_000;
/** Where a browser writes the port to connect to, in its profile. */
const PORT_FILE = "DevToolsActivePort";

const { WSL_DISTRO_NAME, LOCALAPPDATA } = Bun.env;
export const IS_WSL = process.platform === "linux" && Boolean(WSL_DISTRO_NAME);

const WINDOWS_PATHS = [
  "Program Files/Google/Chrome/Application/chrome.exe",
  "Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "Program Files/Microsoft/Edge/Application/msedge.exe",
];
const MAC_PATHS = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
];
const COMMANDS = [
  "google-chrome",
  "google-chrome-stable",
  "chromium",
  "chromium-browser",
  "microsoft-edge",
  "brave-browser",
];

/** The path to a browser based on Chrome. On WSL, Windows ones are first, since those are likelier to be set up. */
export async function findBrowser(option: string | undefined): Promise<string> {
  if (option !== undefined) {
    if (!(await Bun.file(option).exists())) {
      throw new InputError(`${option}: there's no browser there`);
    }
    return option;
  }
  const paths = [
    ...(IS_WSL ? WINDOWS_PATHS.map((path) => `/mnt/c/${path}`) : []),
    ...(process.platform === "win32"
      ? WINDOWS_PATHS.map((path) => `C:/${path}`)
      : []),
    ...(process.platform === "darwin" ? MAC_PATHS : []),
  ];
  for (const path of paths) {
    if (await Bun.file(path).exists()) {
      return path;
    }
  }
  for (const command of COMMANDS) {
    const path = Bun.which(command);
    if (path !== null) {
      return path;
    }
  }
  throw new InputError(
    "Can't find Chrome, or a browser based on it. If you have one, use `--browser <path>`.",
  );
}

/** A Windows program run from WSL, which needs Windows paths. */
function isWindowsProgram(path: string): boolean {
  return IS_WSL && /\.exe$/i.test(path);
}

export async function outputOf(command: string[]): Promise<string> {
  let output;
  try {
    const child = Bun.spawn(command, { stdout: "pipe", stderr: "ignore" });
    output = (await child.stdout.text()).trim();
  } catch (error) {
    throw new InputError(
      `Can't run \`${command.join(" ")}\`: ${messageOf(error)}`,
      { cause: error },
    );
  }
  if (output === "") {
    throw new InputError(`\`${command.join(" ")}\` didn't print anything`);
  }
  return output;
}

/** Windows browsers can't lock files in WSL, so their profile has to be in Windows. */
async function windowsProfile(): Promise<string> {
  const folder = await outputOf(["cmd.exe", "/d", "/c", "echo %LOCALAPPDATA%"]);
  return join(await outputOf(["wslpath", "-u", folder]), "omny/browser");
}

function ownProfile(): string {
  return process.platform === "win32"
    ? join(LOCALAPPDATA ?? join(homedir(), "AppData/Local"), "omny/browser")
    : join(baseFolder("XDG_STATE_HOME", ".local/state"), "omny/browser");
}

/** Where a browser keeps the OMNY session, apart from the user's own profile. */
export async function profileFor(browser: string): Promise<string> {
  return isWindowsProgram(browser) ? await windowsProfile() : ownProfile();
}

/** Every place that `profileFor` could have used. */
export async function allProfiles(): Promise<string[]> {
  return [ownProfile(), ...(IS_WSL ? [await windowsProfile()] : [])];
}

/** The address to control the browser that's using `profile`, if it has written it. */
async function readAddress(profile: string): Promise<string | null> {
  try {
    const text = await Bun.file(join(profile, PORT_FILE)).text();
    const [port, path] = text.split("\n");
    return port && path ? `ws://127.0.0.1:${port}${path}` : null;
  } catch {
    // It isn't there yet, or it's still being written.
    return null;
  }
}

async function connect(address: string): Promise<WebSocket> {
  const { promise, resolve, reject } = Promise.withResolvers<WebSocket>();
  const socket = new WebSocket(address);
  socket.onopen = () => resolve(socket);
  socket.onerror = () => reject(new Error(`can't connect to ${address}`));
  const timer = setTimeout(() => {
    reject(new Error(`timed out connecting to ${address}`));
    socket.close();
  }, CONNECT_TIMEOUT);
  try {
    return await promise;
  } finally {
    clearTimeout(timer);
  }
}

/** Connect to the browser already using `profile`, such as after a crash, if there is one. */
async function reconnect(profile: string): Promise<Browser | null> {
  const address = await readAddress(profile);
  if (address === null) {
    return null;
  }
  try {
    return new Browser(await connect(address));
  } catch {
    // The file is left over from a browser that has closed.
    return null;
  }
}

async function makeProfile(profile: string): Promise<void> {
  try {
    // Only this user can read it, since it can have an OMNY session.
    await mkdir(profile, { recursive: true, mode: 0o700 });
    await rm(join(profile, PORT_FILE), { force: true });
  } catch (error) {
    throw new InputError(`${profile}: can't be used: ${messageOf(error)}`, {
      cause: error,
    });
  }
}

async function start(path: string, profile: string, args: readonly string[]) {
  const profileArgument = isWindowsProgram(path)
    ? await outputOf(["wslpath", "-w", profile])
    : profile;
  try {
    return Bun.spawn(
      [
        path,
        `--user-data-dir=${profileArgument}`,
        "--no-first-run",
        "--no-default-browser-check",
        // Otherwise, closing the browser signs the user out of OMNY.
        "--restore-last-session",
        ...args,
      ],
      { stdin: "ignore", stdout: "ignore", stderr: "ignore", detached: true },
    );
  } catch (error) {
    throw new InputError(`${path}: can't be started: ${messageOf(error)}`, {
      cause: error,
    });
  }
}

/**
 * A visible browser window, controlled with the Chrome DevTools Protocol.
 * `Bun.WebView` uses it too, but can't show a window.
 */
export class Browser {
  private readonly pending = new Map<number, Pending>();
  private lastId = 0;
  private readonly closedPages = new Set<string>();
  private readonly closed = Promise.withResolvers<void>();

  constructor(
    private readonly socket: WebSocket,
    /** Once its process has ended, if this started it. */
    private readonly exited: Promise<unknown> = Promise.resolve(),
  ) {
    socket.onmessage = ({ data }) => this.receive(JSON.parse(String(data)));
    socket.onclose = () => {
      for (const { reject } of this.pending.values()) {
        reject(new BrowserClosedError("The browser was closed"));
      }
      this.pending.clear();
      this.closed.resolve();
    };
  }

  /** Open a window at `url`, with a profile of its own. */
  static async open(
    path: string,
    profile: string,
    url: string,
    flags: readonly string[] = [],
  ): Promise<Browser> {
    const running = await reconnect(profile);
    if (running) {
      await running.openPage(url);
      return running;
    }

    await makeProfile(profile);
    const child = await start(path, profile, [
      // Any free port. Only programs on this computer can connect to it.
      "--remote-debugging-port=0",
      ...flags,
      url,
    ]);
    child.unref();

    const deadline = Date.now() + START_TIMEOUT;
    let address = null;
    while (address === null) {
      await Bun.sleep(100);
      address = await readAddress(profile);
      if (address === null && Date.now() > deadline) {
        throw new InputError(
          `${path}: didn't start correctly. If it's already open with the profile in ${profile}, close it and try again.`,
        );
      }
    }
    try {
      return new Browser(await connect(address), child.exited);
    } catch (error) {
      const hint = isWindowsProgram(path)
        ? " WSL can only reach a Windows browser with `networkingMode=mirrored` in `.wslconfig`." +
          " Otherwise, install Chrome in WSL and use it with `--browser <path>`."
        : "";
      throw new InputError(
        `The browser opened, but it can't be controlled: ${messageOf(error)}.${hint}`,
        { cause: error },
      );
    }
  }

  /** Close the browser that's using `profile`, if there is one. */
  static async closeRunning(profile: string): Promise<void> {
    await (await reconnect(profile))?.close();
  }

  private receive(message: unknown): void {
    if (typeof message !== "object" || message === null) {
      return;
    }
    if ("id" in message && typeof message.id === "number") {
      const pending = this.pending.get(message.id);
      this.pending.delete(message.id);
      if ("error" in message) {
        const reason = stringIn(message.error, "message") ?? "unknown error";
        pending?.reject(new BrowserError(reason));
      } else {
        pending?.resolve("result" in message ? message.result : undefined);
      }
    } else if (
      "method" in message &&
      message.method === "Target.detachedFromTarget" &&
      "params" in message
    ) {
      // Otherwise, whatever was running in a closed tab would never end.
      const session = stringIn(message.params, "sessionId");
      for (const [id, pending] of this.pending) {
        if (pending.session !== undefined && pending.session === session) {
          this.pending.delete(id);
          pending.reject(new BrowserError("the browser tab was closed"));
        }
      }
    }
  }

  private send(
    method: string,
    params: Readonly<Record<string, unknown>> = {},
    session?: string,
  ): Promise<unknown> {
    if (this.socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new BrowserClosedError("The browser was closed"));
    }
    const { promise, resolve, reject } = Promise.withResolvers<unknown>();
    const id = ++this.lastId;
    this.pending.set(id, { session, resolve, reject });
    this.socket.send(
      JSON.stringify({ id, method, params, sessionId: session }),
    );
    return promise;
  }

  /** The open tabs. This only looks at their addresses, not what's in them. */
  async pages(): Promise<Page[]> {
    return (await this.listPages()).filter(
      ({ id }) => !this.closedPages.has(id),
    );
  }

  /** The open tabs, and any that are still closing. */
  private async listPages(): Promise<Page[]> {
    const result = await this.send("Target.getTargets");
    const targets =
      typeof result === "object" && result !== null && "targetInfos" in result
        ? result.targetInfos
        : null;
    if (!Array.isArray(targets)) {
      throw new BrowserError("the browser didn't list its tabs");
    }
    return targets.flatMap((target: unknown) => {
      const id = stringIn(target, "targetId");
      const url = stringIn(target, "url");
      return stringIn(target, "type") === "page" && id !== null && url !== null
        ? [{ id, url }]
        : [];
    });
  }

  /** Open a tab, and return its ID. */
  async openPage(url: string, background = false): Promise<string> {
    const result = await this.send("Target.createTarget", { url, background });
    return required(result, "targetId");
  }

  /** Open a tab in the background, and return a session to run code in it. */
  async openWorker(url: string): Promise<{ id: string; session: string }> {
    const id = await this.openPage("about:blank", true);
    const session = required(
      await this.send("Target.attachToTarget", { targetId: id, flatten: true }),
      "sessionId",
    );
    const result = await this.send("Page.navigate", { url }, session);
    const problem = stringIn(result, "errorText");
    if (problem) {
      await this.closePage(id);
      throw new BrowserError(`can't open ${url}: ${problem}`);
    }
    return { id, session };
  }

  async closePage(id: string): Promise<void> {
    this.closedPages.add(id);
    await this.send("Target.closeTarget", { targetId: id });
  }

  /** Run code in a tab, and return its result, which has to be possible as JSON. */
  async evaluate(session: string, expression: string): Promise<unknown> {
    const result = await this.send(
      "Runtime.evaluate",
      { expression, awaitPromise: true, returnByValue: true },
      session,
    );
    if (typeof result !== "object" || result === null) {
      throw new BrowserError("the browser didn't return anything");
    }
    if ("exceptionDetails" in result) {
      throw new BrowserError(
        stringIn(result.exceptionDetails, "text") ?? "unknown error",
      );
    }
    return "result" in result &&
      typeof result.result === "object" &&
      result.result !== null &&
      "value" in result.result
      ? result.result.value
      : undefined;
  }

  /** Close every window, and wait until the profile is saved. */
  async close(): Promise<void> {
    try {
      // Tabs are opened again the next time, so don't let them pile up.
      // Leave one open, since closing the last one ends the session.
      const [, ...others] = await this.pages();
      for (const { id } of others) {
        await this.closePage(id);
      }
      // They take a moment to close, and ones still open would be opened again.
      for (let i = 0; i < 20 && (await this.listPages()).length > 1; i++) {
        await Bun.sleep(100);
      }
    } catch (error) {
      if (!(
        error instanceof BrowserError || error instanceof BrowserClosedError
      )) {
        throw error;
      }
    }
    this.send("Browser.close").catch(() => {
      // It can close before it answers.
    });
    // It disconnects first, and then finishes saving cookies.
    await Promise.race([
      Promise.all([this.closed.promise, this.exited]),
      Bun.sleep(CLOSE_TIMEOUT),
    ]);
    this.socket.close();
  }
}

function stringIn(value: unknown, key: string): string | null {
  if (typeof value !== "object" || value === null || !(key in value)) {
    return null;
  }
  const field: unknown = Reflect.get(value, key);
  return typeof field === "string" ? field : null;
}

function required(value: unknown, key: string): string {
  const text = stringIn(value, key);
  if (text === null) {
    throw new BrowserError(`the browser's answer has no "${key}"`);
  }
  return text;
}
