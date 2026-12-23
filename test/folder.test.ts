import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { csv, omnyZip } from "./exports.ts";

const MAIN = join(import.meta.dir, "../src/cli/main.ts");
let dir: string;

const JANUARY = omnyZip({
  from: "2025-02-01",
  to: "2025-01-01",
  made: "2025-03-01T12:00:00Z",
  rows: [
    { time: "2025-01-20 09:00:00", fare: 290 },
    { time: "2025-01-05 09:00:00", fare: 290 },
  ],
});

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "omny-test-"));
  await Bun.write(join(dir, "january.zip"), JANUARY);
  await Bun.write(join(dir, "again.zip"), JANUARY);
  await Bun.write(
    join(dir, "one-day.csv"),
    csv([{ time: "2025-01-20 09:00:00", fare: 290 }]),
  );
  await Bun.write(
    join(dir, "april.csv"),
    csv([{ time: "2025-04-01 09:00:00", fare: 290 }]),
  );
  await Bun.write(join(dir, "empty.csv"), csv([]));
  await Bun.write(join(dir, "page.zip"), "<html></html>");
});

afterEach(() => rm(dir, { recursive: true }));

async function omny(...args: string[]) {
  const child = Bun.spawn([process.execPath, MAIN, ...args], {
    cwd: dir,
    env: {
      ...Bun.env,
      XDG_CONFIG_HOME: join(dir, "config"),
      XDG_DATA_HOME: join(dir, "data"),
    },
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

function defaultFolder(): string {
  return join(dir, "data/omny");
}
const JANUARY_NAME = "trip_history 2025-01-05 to 2025-01-20.zip";

test("importing names files by their dates, and doesn't change the originals", async () => {
  const { stdout, stderr, exitCode } = await omny(
    "import",
    "january.zip",
    "april.csv",
  );
  expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
  expect(stdout).toStartWith(`Imported 2 files to ${defaultFolder()}\n`);
  expect((await readdir(defaultFolder())).sort()).toEqual([
    JANUARY_NAME,
    "trip_history 2025-04-01 to 2025-04-01.csv",
  ]);
  for (const path of [
    join(dir, "january.zip"),
    join(defaultFolder(), JANUARY_NAME),
  ]) {
    expect(await Bun.file(path).bytes()).toEqual(new Uint8Array(JANUARY));
  }
});

test("copies and empty exports are skipped", async () => {
  const first = await omny("import", "january.zip", "again.zip", "empty.csv");
  expect(first.stdout).toStartWith("Imported 1 file to ");
  expect(first.stdout).toMatch(/again\.zip +already there +trip_history/);
  expect(first.stdout).toMatch(/empty\.csv +skipped +it has no trips/);
  const second = await omny("import", "again.zip");
  expect(second.stdout).toStartWith("Imported 0 files to ");
  expect(second.exitCode).toBe(0);
  expect(await readdir(defaultFolder())).toEqual([JANUARY_NAME]);
});

test("a different export with the same dates gets another name", async () => {
  const rows = ["05", "10", "20"].map((day) => ({
    time: `2025-01-${day} 09:00:00`,
    fare: 290,
  }));
  await Bun.write(
    join(dir, "more.zip"),
    omnyZip({ from: "2025-02-01", to: "2025-01-01", rows }),
  );
  await omny("import", "january.zip", "more.zip");
  expect((await readdir(defaultFolder())).sort()).toEqual([
    "trip_history 2025-01-05 to 2025-01-20 (2).zip",
    JANUARY_NAME,
  ]);
});

test("bad files don't stop the others", async () => {
  await Bun.write(
    join(dir, "conflict.csv"),
    csv([
      {
        time: "2025-06-01 09:00:00",
        fare: 290,
        reference: "REF CARD-A 2025-01-05 09:00:00",
      },
    ]),
  );
  const { stdout, stderr, exitCode } = await omny(
    "import",
    "page.zip",
    "january.zip",
    "conflict.csv",
    "missing.zip",
  );
  expect(stdout).toStartWith("Imported 1 file to ");
  expect(stderr).toContain("page.zip: is a web page");
  expect(stderr).toContain("conflict.csv: doesn't match the exports already");
  expect(stderr).toContain("missing.zip: can't be read");
  expect(exitCode).toBe(1);
  expect(await readdir(defaultFolder())).toEqual([JANUARY_NAME]);
});

test("status shows gaps, and files that others cover", async () => {
  expect((await omny("status")).stdout).toStartWith("No exports in ");
  await omny("import", "january.zip", "one-day.csv", "april.csv");
  const { stdout, exitCode } = await omny("status");
  expect(exitCode).toBe(0);
  expect(stdout).toContain("trip_history 2025-01-20 to 2025-01-20.csv*");
  expect(stdout).not.toContain(`${JANUARY_NAME}*`);
  expect(stdout).toMatch(/Trips +3\n/);
  expect(stdout).toMatch(
    /Missing +Feb 01, 2025 12:00 AM to Apr 01, 2025 {2}9:00 AM\n/,
  );
  expect(stdout).toMatch(
    /Up to date as of +Apr 01, 2025 {2}9:00 AM, [\d,]+ days ago\n/,
  );
});

test("summary uses the folder without files", async () => {
  const empty = await omny("summary");
  expect(empty.stderr).toContain(
    `no exports in ${defaultFolder()}, so add some`,
  );
  expect(empty.exitCode).toBe(1);
  await omny("import", "january.zip", "april.csv");
  const fromFolder = await omny("summary");
  expect(fromFolder).toEqual(await omny("summary", "january.zip", "april.csv"));
  expect(fromFolder.stdout).toMatch(/Trips +3\n/);
});

test("another folder can be used once or from now on", async () => {
  expect((await omny("folder")).stdout).toBe(`${defaultFolder()}\n`);
  await omny("import", "january.zip", "--folder", "once");
  expect(await readdir(join(dir, "once"))).toEqual([JANUARY_NAME]);

  expect((await omny("folder", "saved")).exitCode).toBe(0);
  expect((await omny("folder")).stdout).toBe(`${join(dir, "saved")}\n`);
  await omny("import", "january.zip");
  expect(await readdir(join(dir, "saved"))).toEqual([JANUARY_NAME]);

  expect(await omny("folder", "april.csv")).toMatchObject({
    stderr: `${join(dir, "april.csv")}: isn't a folder\n`,
    exitCode: 1,
  });
});

test("broken settings are an error, not the default folder", async () => {
  const settings = join(dir, "config/omny/settings.json");
  await Bun.write(settings, "{");
  const result = await omny("import", "january.zip");
  expect(result.stderr).toStartWith(`${settings}: can't be read`);
  expect(result.exitCode).toBe(1);
});
