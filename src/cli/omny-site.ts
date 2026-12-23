import { OMNY } from "../core/download.ts";
import { type Browser, BrowserClosedError, BrowserError } from "./browser.ts";
import { InputError } from "./errors.ts";

export type Reply =
  | { readonly kind: "file"; readonly bytes: Uint8Array<ArrayBuffer> }
  | { readonly kind: "signed-out" }
  | {
      readonly kind: "failed";
      readonly reason: string;
      readonly canRetry: boolean;
    };

/** Where exports are downloaded from. */
export interface Site {
  download(url: string): Promise<Reply>;
  /** Wait until the user may have signed in. It can be too early, so check again. */
  waitForSignIn(): Promise<void>;
  /** How the user signs in. */
  readonly signInHelp: string;
  /** What the user should know during the downloads, if anything. */
  readonly note: string | null;
  close(): Promise<void>;
}

/** OMNY can take minutes for a year. */
const DOWNLOAD_TIMEOUT = 3 * 60 * 1000;
const SIGN_IN_TIMEOUT = 15 * 60 * 1000;
const SIGN_IN_PATH = "/signin";
/** A page on OMNY's site with nothing in it, so that downloads can be run from it. */
const WORKER_PATH = "/robots.txt";

type PageReply =
  | {
      readonly status: number;
      readonly url: string;
      readonly type: string;
      readonly base64: string;
    }
  | { readonly error: string; readonly isTimeout: boolean };

/** Runs in the page, so it can't use anything outside of it. */
async function fetchInPage(url: string, timeout: number): Promise<PageReply> {
  try {
    const response = await fetch(url, {
      credentials: "same-origin",
      cache: "no-store",
      signal: AbortSignal.timeout(timeout),
    });
    const bytes = new Uint8Array(await response.arrayBuffer());
    let binary = "";
    for (const byte of bytes) {
      binary += String.fromCharCode(byte);
    }
    return {
      status: response.status,
      url: response.url,
      type: response.headers.get("content-type") ?? "",
      base64: btoa(binary),
    };
  } catch (error) {
    return {
      error: String(error),
      isTimeout: error instanceof Error && error.name === "TimeoutError",
    };
  }
}

function isPageReply(value: unknown): value is PageReply {
  return (
    typeof value === "object" &&
    value !== null &&
    ("error" in value || "base64" in value)
  );
}

function isSignIn(url: URL): boolean {
  return (
    url.pathname === SIGN_IN_PATH || url.pathname.startsWith(`${SIGN_IN_PATH}/`)
  );
}

export function signInUrl(site = OMNY): string {
  return new URL(SIGN_IN_PATH, site).href;
}

/** OMNY, in a browser window where the user signs in. */
export class OmnySite implements Site {
  private worker: { readonly id: string; readonly session: string } | null =
    null;
  /** The address of each tab when it last looked signed in. */
  private readonly checked = new Map<string, string>();

  /** If the session has worked, so signing in again needs a new tab. */
  private wasSignedIn = false;

  readonly note = null;
  readonly signInHelp =
    "Sign in to OMNY in the browser window, with your email and password." +
    " Google doesn't allow signing in with it there, so use `--my-browser` for that." +
    " This continues by itself once you have.";

  /** `browser` has to have been opened at `signInUrl`. */
  constructor(
    private readonly browser: Browser,
    private readonly site = OMNY,
  ) {}

  async close(): Promise<void> {
    try {
      await this.closeWorker();
    } catch (error) {
      if (!(error instanceof BrowserClosedError)) {
        throw error;
      }
    }
    await this.browser.close();
  }

  async download(url: string): Promise<Reply> {
    let reply: unknown;
    try {
      this.worker ??= await this.browser.openWorker(
        new URL(WORKER_PATH, this.site).href,
      );
      reply = await this.browser.evaluate(
        this.worker.session,
        `(${fetchInPage.toString()})(${JSON.stringify(url)}, ${DOWNLOAD_TIMEOUT})`,
      );
    } catch (error) {
      if (error instanceof BrowserError) {
        await this.closeWorker();
        return { kind: "failed", reason: error.message, canRetry: true };
      }
      throw error;
    }
    if (!isPageReply(reply)) {
      throw new TypeError("the download didn't return a reply");
    }
    return this.understand(reply);
  }

  private async closeWorker(): Promise<void> {
    const { worker } = this;
    this.worker = null;
    if (worker) {
      try {
        await this.browser.closePage(worker.id);
      } catch (error) {
        // It may be closed already, which is fine.
        if (error instanceof BrowserClosedError) {
          throw error;
        }
      }
    }
  }

  private understand(reply: PageReply): Reply {
    if ("error" in reply) {
      return {
        kind: "failed",
        reason: reply.isTimeout
          ? `OMNY took over ${DOWNLOAD_TIMEOUT / 60_000} minutes`
          : `the connection to OMNY failed (${reply.error})`,
        canRetry: true,
      };
    }
    const { status, url, type, base64 } = reply;
    if (isSignIn(new URL(url)) || status === 401) {
      return { kind: "signed-out" };
    }
    if (status !== 200) {
      return {
        kind: "failed",
        reason: `OMNY answered with an error (${status})`,
        canRetry: status >= 500 || status === 408 || status === 429,
      };
    }
    if (type.startsWith("text/html")) {
      return {
        kind: "failed",
        reason: "OMNY sent a web page instead of an export",
        canRetry: true,
      };
    }
    this.wasSignedIn = true;
    return { kind: "file", bytes: Uint8Array.fromBase64(base64) };
  }

  async waitForSignIn(): Promise<void> {
    const { origin } = new URL(this.site);
    const deadline = Date.now() + SIGN_IN_TIMEOUT;
    while (Date.now() < deadline) {
      const pages = (await this.browser.pages()).filter(
        ({ id }) => id !== this.worker?.id,
      );
      const omnyPages = pages.flatMap(({ id, url }) => {
        const parsed = URL.parse(url);
        return parsed?.origin === origin ? [{ id, url: parsed }] : [];
      });
      if (
        pages.length === 0 ||
        (this.wasSignedIn && !omnyPages.some(({ url }) => isSignIn(url)))
      ) {
        await this.browser.openPage(signInUrl(this.site));
      }
      this.wasSignedIn = false;

      for (const { id, url } of omnyPages) {
        if (isSignIn(url)) {
          this.checked.delete(id);
        } else if (this.checked.get(id) !== url.href) {
          this.checked.set(id, url.href);
          return;
        }
      }
      await Bun.sleep(500);
    }
    throw new InputError(
      `Nobody signed in to OMNY for ${SIGN_IN_TIMEOUT / 60_000} minutes`,
    );
  }
}
