import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

import { Browser, BrowserClosedError } from "../src/cli/browser.ts";
import { OmnySite, signInUrl } from "../src/cli/omny-site.ts";

/** Chrome in GitHub Actions, or the one Playwright downloads. */
function testBrowser(): string | null {
  const glob = new Bun.Glob("chromium-*/chrome-linux*/chrome");
  const cwd = join(homedir(), ".cache/ms-playwright");
  try {
    const [found] = [...glob.scanSync({ cwd, absolute: true })];
    return Bun.which("google-chrome") ?? found ?? null;
  } catch {
    return Bun.which("google-chrome");
  }
}

const FLAGS = ["--headless=new", "--no-sandbox"];
const BROWSER = testBrowser();

describe.skipIf(BROWSER === null)("a real browser, and a made-up OMNY", () => {
  const FILE = new Uint8Array([0, 80, 75, 255, 128]);
  let profile: string;
  let session = "";
  let server: Bun.Server<undefined>;
  let browser: Browser;
  let site: OmnySite;

  function html(script: string) {
    return new Response(`<script>${script}</script>`, {
      headers: { "content-type": "text/html" },
    });
  }

  beforeAll(async () => {
    profile = await mkdtemp(join(tmpdir(), "omny-test-"));
    server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      routes: {
        "/robots.txt": new Response("hi"),
        // Signs in by itself, after a page in between, like one for a code.
        "/signin": () =>
          html(`setTimeout(() => { location.href = "/code" }, 700)`),
        "/code": () => {
          session = crypto.randomUUID();
          return html(
            `setTimeout(() => { document.cookie = "session=${session}"; location.href = "/account" }, 1500)`,
          );
        },
        "/account": () => html(""),
        "/file": (request) =>
          session !== "" && request.cookies.get("session") === session
            ? new Response(FILE)
            : Response.redirect("/signin?errorMessage=no"),
        "/page": () => html(""),
        "/busy": new Response("", { status: 503 }),
        "/missing": new Response("", { status: 404 }),
      },
      error: () => new Response("", { status: 500 }),
    });
    browser = await Browser.open(
      BROWSER ?? "",
      profile,
      signInUrl(server.url.href),
      ["--headless=new", "--no-sandbox"],
    );
    site = new OmnySite(browser, server.url.href);
  }, 40_000);

  afterAll(async () => {
    await browser.close();
    await server.stop(true);
    await rm(profile, { recursive: true, force: true, maxRetries: 10 });
  }, 30_000);

  const download = (path: string) =>
    site.download(new URL(path, server.url).href);

  async function signIn(): Promise<number> {
    let waits = 0;
    let reply = await download("/file");
    while (reply.kind === "signed-out") {
      await site.waitForSignIn();
      waits++;
      reply = await download("/file");
    }
    expect(reply).toEqual({ kind: "file", bytes: FILE });
    return waits;
  }

  test("signs in, and again once the session expires", async () => {
    expect(await signIn()).toBeGreaterThan(0);
    session = "";
    expect(await signIn()).toBeGreaterThan(0);
  }, 30_000);

  test("what went wrong, and whether to retry", async () => {
    expect(await download("/busy")).toMatchObject({
      reason: "OMNY answered with an error (503)",
      canRetry: true,
    });
    expect(await download("/missing")).toMatchObject({ canRetry: false });
    expect(await download("/page")).toMatchObject({
      reason: "OMNY sent a web page instead of an export",
    });
    const offline = await site.download("http://127.0.0.1:1/file");
    expect(offline).toMatchObject({ kind: "failed", canRetry: true });
  });

  test("connects to a browser that was left open", async () => {
    const again = await Browser.open("unused", profile, "about:blank");
    expect((await again.pages()).map(({ url }) => url)).toContain(
      "about:blank",
    );
  });

  test("stays signed in after closing the browser", async () => {
    await signIn();
    await site.close();
    browser = await Browser.open(
      BROWSER ?? "",
      profile,
      server.url.href,
      FLAGS,
    );
    site = new OmnySite(browser, server.url.href);
    expect((await download("/file")).kind).toBe("file");
    // One that was left, the new one, and the one for downloads.
    expect((await browser.pages()).length).toBeLessThanOrEqual(3);
  }, 30_000);

  test("a closed browser", async () => {
    await Browser.closeRunning(profile);
    await expect(download("/file")).rejects.toThrow(BrowserClosedError);
  }, 30_000);
});
