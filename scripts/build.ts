/** Build the website, with the version it's from, and the service worker that saves it. */
import { join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";

import packageJson from "../package.json" with { type: "json" };
import type { Precache } from "../src/sw/precache.ts";
import type { BuildInfo } from "../src/web/build-info.ts";

const ROOT = join(import.meta.dir, "..");

async function git(...args: readonly string[]): Promise<string> {
  return (await Bun.$`git ${args}`.cwd(ROOT).text()).trim();
}

/** The version is `major.minor` from `package.json`, then the number of commits, so every push has a new one. */
async function buildInfo(): Promise<BuildInfo> {
  if ((await git("rev-parse", "--is-shallow-repository")) === "true") {
    throw new Error(
      "the version counts commits, so it needs the full git history, not a shallow clone",
    );
  }
  const [major, minor] = packageJson.version.split(".");
  return {
    version: `${major}.${minor}.${await git("rev-list", "--count", "HEAD")}`,
    commit: await git("rev-parse", "HEAD"),
    commitDate: await git("log", "-1", "--format=%cI"),
    modified: (await git("status", "--porcelain")) !== "",
  };
}

const { values } = parseArgs({
  options: { outdir: { type: "string", default: join(ROOT, "dist") } },
});

/** The path and integrity hash of each file that was built. */
async function precache(
  outputs: readonly Bun.BuildArtifact[],
  outdir: string,
): Promise<Precache> {
  const files = await Promise.all(
    outputs.map(async (output): Promise<[string, string]> => {
      const path = relative(outdir, output.path).replaceAll("\\", "/");
      const hash = new Bun.CryptoHasher("sha384")
        .update(await output.arrayBuffer())
        .digest("base64");
      return [path === "index.html" ? "" : path, `sha384-${hash}`];
    }),
  );
  files.sort(([a], [b]) => (a < b ? -1 : 1));
  const id = new Bun.CryptoHasher("sha256")
    .update(JSON.stringify(files))
    .digest("hex")
    .slice(0, 16);
  return { id, files: Object.fromEntries(files) };
}

const outdir = resolve(values.outdir);

const { outputs } = await Bun.build({
  entrypoints: [join(ROOT, "src/web/index.html")],
  outdir,
  minify: true,
  naming: { chunk: "index-[hash].[ext]" },
  define: {
    "process.env.NODE_ENV": JSON.stringify("production"),
    __BUILD_INFO__: JSON.stringify(await buildInfo()),
  },
});

await Bun.build({
  entrypoints: [join(ROOT, "src/sw/sw.ts")],
  outdir,
  minify: true,
  // Browsers find new versions of it by its name, so that can't change.
  naming: "[name].[ext]",
  define: { __PRECACHE__: JSON.stringify(await precache(outputs, outdir)) },
});
