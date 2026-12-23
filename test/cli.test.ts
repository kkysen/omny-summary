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
  await Bun.write(
    join(dir, "family.csv"),
    csv([
      { time: "2025-03-10 09:00:00", fare: 290, card: "MINE-21" },
      { time: "2025-03-03 09:00:00", fare: 290, card: "MINE-21" },
      { time: "2025-03-02 09:00:00", fare: 290, card: "THEIRS-31" },
    ]),
  );
  await Bun.write(join(dir, "page.zip"), "<html></html>");
});

afterAll(() => rm(dir, { recursive: true }));

/** Keep the tests away from the real settings and exports. */
function homes() {
  return {
    XDG_CONFIG_HOME: join(dir, "config"),
    XDG_DATA_HOME: join(dir, "data"),
  };
}

/** Run in another time zone, which must not change anything. */
async function omny(...args: string[]) {
  const child = Bun.spawn([process.execPath, MAIN, ...args], {
    cwd: dir,
    env: { ...Bun.env, ...homes(), TZ: "Asia/Tokyo" },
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

test("--fare-cap for each calendar month", async () => {
  const args = ["new.zip", "old.csv", "--fare-cap", "$3 fare, $5/month"];
  const { stdout, stderr, exitCode } = await omny("summary", ...args);
  expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
  expect(stdout).toMatch(/\$3 fare, \$5\/month +2 rides in a calendar month/);
  const json = await omny("summary", ...args, "--json");
  expect(json.stdout).toContain('"days": "month"');
});

test("--json", async () => {
  const args = ["new.zip", "old.csv", "--fare-cap", "$5/30 days", "--json"];
  const { stdout, stderr, exitCode } = await omny("summary", ...args);
  expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
  expect(JSON.parse(stdout)).toMatchSnapshot();
  expect(stdout).not.toContain("CARD-A");
});

/** Run in a terminal, and return what it showed. */
async function omnyInTerminal(
  columns: number,
  env: Record<string, string>,
  ...args: string[]
) {
  const chunks: Uint8Array[] = [];
  const ended = Promise.withResolvers<void>();
  const child = Bun.spawn([process.execPath, MAIN, ...args], {
    cwd: dir,
    env: {
      ...Bun.env,
      ...homes(),
      TERM: "xterm-256color",
      NO_COLOR: "",
      ...env,
    },
    terminal: {
      cols: columns,
      rows: 50,
      data: (_, chunk) => {
        chunks.push(chunk.slice());
      },
      exit: () => ended.resolve(),
    },
  });
  expect(await child.exited).toBe(0);
  child.terminal?.close();
  await ended.promise;
  return Buffer.concat(chunks).toString().replaceAll("\r\n", "\n");
}

test.each([100, 80, 40])("a terminal with %d columns", async (columns) => {
  const text = await omnyInTerminal(columns, {}, "summary", "new.zip");
  expect(text).toContain("\x1b[1mOverview\x1b[22m\n");
  for (const line of text.split("\n")) {
    expect(Bun.stringWidth(line)).toBeLessThanOrEqual(columns);
  }
});

test("--fare-cap presets and --ride-change", async () => {
  const args = ["--fare-cap", "presets", "--ride-change", "+100%"];
  const { stdout, exitCode } = await omny("summary", "new.zip", ...args);
  expect(exitCode).toBe(0);
  const section = stdout.slice(stdout.indexOf("Fare caps"));
  expect(section).toMatchSnapshot();
});

test("wrapped", async () => {
  const args = ["new.zip", "old.csv", "--year", "2025"];
  const { stdout, stderr, exitCode } = await omny("wrapped", ...args);
  expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
  expect(stdout).toMatchSnapshot();
  expect(await omny("wrapped", "new.zip", "--year", "2020")).toEqual({
    stdout: "",
    stderr: "no trips in any export from 2020-01-01 to 2020-12-31\n",
    exitCode: 1,
  });
});

test.each([100, 80, 40])("wrapped with %d columns", async (columns) => {
  const text = await omnyInTerminal(columns, {}, "wrapped", "new.zip");
  expect(text).toContain("Every day");
  for (const line of text.split("\n")) {
    expect(Bun.stringWidth(line)).toBeLessThanOrEqual(columns);
  }
});

test("--trends", async () => {
  const run = (...args: string[]) =>
    omnyInTerminal(80, { NO_COLOR: "1" }, "summary", ...args);
  const files = ["new.zip", "old.csv"];
  const main = await run(...files);
  expect(main).toContain("  Per ride\n      $2.95  ");
  expect(main).not.toContain("Bus rides\n");
  expect(await run(...files, "--trends", "all")).toContain("Bus rides\n");
  expect(await run(...files, "--trends", "none")).not.toContain("Over time");
  // It's only one month.
  expect(await run("new.zip")).not.toContain("  Per ride\n");
});

test("$NO_COLOR turns colors off, but not bars", async () => {
  const env = { NO_COLOR: "1" };
  const text = await omnyInTerminal(100, env, "summary", "new.zip");
  expect(text).not.toContain("\x1b");
  expect(text).toContain("█");
});

test("--weeks", async () => {
  const run = async (...args: string[]) => {
    const { stdout } = await omny("summary", "family.csv", ...args);
    return stdout;
  };
  expect(await run()).not.toContain("Calendar weeks");
  const all = await run("--weeks", "all", "--week-start", "Sunday");
  const start = all.indexOf("Calendar weeks");
  expect(
    all.slice(start, all.indexOf("This week's cap", start)),
  ).toMatchSnapshot();
});

test("cards are left out once, or from now on", async () => {
  const rides = async (...args: string[]) => {
    const { stdout } = await omny("summary", "family.csv", ...args);
    expect(stdout).not.toContain("THEIRS");
    return /Without transfers +(\d+)/.exec(stdout)?.[1];
  };
  expect(await rides()).toBe("3");
  expect(await rides("--exclude-card", "31")).toBe("2");
  expect(await rides()).toBe("3");

  // The folder is in the same settings.
  await omny("folder", "exports");
  const { stdout } = await omny("cards", "family.csv", "--exclude", "S-31");
  expect(stdout).toMatch(/S-31 +1 +left out\n/);
  expect(await rides()).toBe("2");
  expect((await omny("summary", "family.csv")).stdout).toContain(
    "This leaves out the card ending in S-31.",
  );
  expect((await omny("wrapped", "family.csv")).stdout).toContain(
    "This leaves out the card ending in S-31.",
  );
  expect(await rides("--all-cards")).toBe("3");
  expect((await omny("folder")).stdout).toBe(`${join(dir, "exports")}\n`);
  await omny("folder", "exports");
  expect(await omny("summary", "family.csv", "--exclude-card", "21")).toEqual({
    stdout: "",
    stderr:
      "every card is left out, so use --all-cards, or `omny cards --include`\n",
    exitCode: 1,
  });

  await omny("cards", "family.csv", "--include", "31");
  expect(await rides()).toBe("3");
});

test("every bad file is listed", async () => {
  const result = await omny("summary", "page.zip", "new.zip", "missing.zip");
  expect(result).toMatchObject({ stdout: "", exitCode: 1 });
  expect(result.stderr).toContain("page.zip: is a web page, not an export");
  expect(result.stderr).toContain("missing.zip: can't be read: ");
});

test.each([
  [[], "missing a command"],
  [["unwrapped"], "unknown command: unwrapped"],
  [["wrapped", "new.zip", "--year", "26"], 'invalid --year: "26"'],
  [["import"], "missing files to import"],
  [["status", "new.zip"], "omny status doesn't take files"],
  [["folder", "a", "b"], "omny folder takes only one folder"],
  [["summary", "new.zip", "--folder", "x"], "--folder can't be used with"],
  [["import", "new.zip", "--json"], "--json"],
  [["summary", "new.zip", "--fare-cap", "$5"], 'invalid --fare-cap: "$5"'],
  [["summary", "new.zip", "--fare-cap", "$5/0 days"], "invalid --fare-cap"],
  [["summary", "new.zip", "--ride-change=-100%"], "invalid --ride-change"],
  [["summary", "new.zip", "--ride-change", "20"], "invalid --ride-change"],
  [["summary", "new.zip", "--from", "2026-02-30"], 'invalid --from: "2026-02'],
  [["summary", "new.zip", "--to", "1/1/26"], 'invalid --to: "1/1/26"'],
  [
    ["summary", "new.zip", "--from", "2026-01-02", "--to", "2026-01-01"],
    "--from 2026-01-02 is after --to 2026-01-01",
  ],
  [["summary", "new.zip", "--trends", "some"], 'invalid --trends: "some"'],
  [["summary", "new.zip", "--weeks", "some"], 'invalid --weeks: "some"'],
  [["summary", "new.zip", "--week-start", "x"], 'invalid --week-start: "x"'],
  [["summary", "new.zip", "--exclude-card", "9"], "no card's number ends in"],
  [["summary", "family.csv", "--exclude-card", "1"], "2 cards end in that"],
  [["wrapped", "new.zip", "--day-start", "24"], 'invalid --day-start: "24"'],
  [["cards", "new.zip", "--exclude", ""], 'invalid --exclude: ""'],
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
  expect(stdout).toStartWith("Usage: omny <command>");
  expect(exitCode).toBe(0);
});
