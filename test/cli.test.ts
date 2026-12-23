import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { csv, omnyZip } from "./exports.ts";

const MAIN = join(import.meta.dir, "../src/cli/main.ts");
let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "omny-test-"));
  await Bun.write(
    join(dir, "new.zip"),
    omnyZip({
      from: "2026-01-10",
      to: "2026-01-01",
      rows: [
        { time: "2026-01-04 12:30:00", fare: 300, mode: "Bus" },
        { time: "2026-01-03 00:05:00", fare: 290 },
      ],
    }),
  );
  await Bun.write(
    join(dir, "old.csv"),
    csv([
      { time: "2025-12-01T20:10:00+00:00", fare: 850, mode: "Light Rail" },
      { time: "2025-12-01T19:00:00+00:00", fare: 290 },
    ]),
  );
  await Bun.write(join(dir, "page.zip"), "<html></html>");
});

afterAll(() => rm(dir, { recursive: true }));

/** Run in another time zone, which must not change anything. */
async function omny(...args: string[]) {
  const child = Bun.spawn([process.execPath, MAIN, ...args], {
    cwd: dir,
    env: { ...Bun.env, TZ: "Asia/Tokyo" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    child.stdout.text(),
    child.stderr.text(),
    child.exited,
  ]);
  return { stdout, stderr, exitCode };
}

test("the whole summary", async () => {
  const result = await omny(
    "summary",
    "new.zip",
    "old.csv",
    "--future-card",
    "--fare-cap",
    "$5/30 days",
  );
  expect(result).toMatchObject({ stderr: "", exitCode: 0 });
  expect(result.stdout).toMatchSnapshot();
});

test("every bad file is listed", async () => {
  const result = await omny("summary", "page.zip", "new.zip", "missing.zip");
  expect(result).toMatchObject({ stdout: "", exitCode: 1 });
  expect(result.stderr).toContain("page.zip: is a web page, not an export");
  expect(result.stderr).toContain("missing.zip: can't be read: ");
});

test.each([
  [[], "missing a command"],
  [["wrapped"], "unknown command: wrapped"],
  [["summary"], "missing files to summarize"],
  [["summary", "new.zip", "--fare-cap", "$5"], 'invalid --fare-cap: "$5"'],
  [["summary", "new.zip", "--fare-cap", "$5/0 days"], "invalid --fare-cap"],
  [["summary", "new.zip", "--from", "2026-02-30"], 'invalid --from: "2026-02'],
  [["summary", "new.zip", "--to", "1/1/26"], 'invalid --to: "1/1/26"'],
  [
    ["summary", "new.zip", "--from", "2026-01-02", "--to", "2026-01-01"],
    "--from 2026-01-02 is after --to 2026-01-01",
  ],
  [["summary", "--oops"], "--oops"],
])("wrong arguments: %j", async (args, message) => {
  const { stdout, stderr, exitCode } = await omny(...args);
  expect(stderr).toContain(message);
  expect(stderr).toContain("omny --help");
  expect({ stdout, exitCode }).toEqual({ stdout: "", exitCode: 2 });
});

test("no trips between --from and --to", async () => {
  const dates = ["--from", "2026-01-05", "--to", "2026-01-06"];
  expect(await omny("summary", "new.zip", ...dates)).toEqual({
    stdout: "",
    stderr: "no trips in any export from 2026-01-05 to 2026-01-06\n",
    exitCode: 1,
  });
});

test("--help", async () => {
  const { stdout, exitCode } = await omny("--help");
  expect(stdout).toStartWith("Usage: omny summary");
  expect(exitCode).toBe(0);
});
