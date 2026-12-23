import { expect, test } from "bun:test";

import { coveredPeriods } from "../src/core/combine.ts";
import { summarize } from "../src/core/summary.ts";
import { trends } from "../src/core/trends.ts";
import { exampleFiles } from "../src/web/example.ts";
import {
  addFiles,
  checkFiles,
  filePeriod,
  loadFile,
} from "../src/web/files.ts";
import { bytes, csv, omnyZip, zip } from "./exports.ts";

const TRIP = { time: "2025-03-03 08:00:00", fare: 290 };

function load(name: string, contents: string | Uint8Array<ArrayBuffer>) {
  const raw = typeof contents === "string" ? bytes(contents) : contents;
  return loadFile(name, () => Promise.resolve(raw));
}

test("bad files have a problem without their own name", async () => {
  const page = await load("page.zip", "<html></html>");
  expect(page).toMatchObject({ name: "page.zip", exports: [] });
  expect(page.problem).toStartWith("is a web page, not an export");

  const inside = await load(
    "all.zip",
    zip([{ name: "2025/trip_history.csv", contents: "oops" }]),
  );
  expect(inside.problem).toStartWith(
    "2025/trip_history.csv in it isn't an OMNY trip history",
  );

  const early = await load(
    "early.csv",
    csv([{ time: "2001-01-01 08:00:00", fare: 290 }]),
  );
  expect(early.problem).toStartWith("has a trip with a wrong date");
});

test("copies are skipped, and a bad file can be replaced", async () => {
  const bad = await load("a.csv", "oops");
  const good = await load("a.csv", csv([TRIP]));
  const copy = await load("a (1).csv", csv([TRIP]));
  expect(addFiles([bad], [good])).toEqual([good]);
  expect(addFiles([good], [copy])).toEqual([good]);
  // In the same drop too.
  expect(addFiles([], [good, copy, bad])).toEqual([good, bad]);
});

test("a file that conflicts doesn't stop the others", async () => {
  const other = { time: "2025-04-04 08:00:00", fare: 290 };
  const files = [
    await load("a.csv", csv([{ ...TRIP, reference: "SAME" }])),
    await load("b.csv", csv([{ ...other, reference: "SAME" }])),
    await load("c.csv", csv([other])),
  ];
  const checked = checkFiles(files);
  const [first, second, third] = checked.files.map(({ problem }) => problem);
  expect(second).toStartWith("doesn't match the files above it");
  expect([first, third]).toEqual([null, null]);
  expect(checked.exports).toHaveLength(2);
  // Without the first one, there's no conflict.
  expect(
    checkFiles(files.slice(1, 2)).files.map(({ problem }) => problem),
  ).toEqual([null]);
});

test("a file's dates are the requested ones, even without trips", async () => {
  const file = await load(
    "empty.zip",
    omnyZip({ from: "2025-05-01", to: "2025-02-01", rows: [] }),
  );
  expect(filePeriod(file)).toMatchObject({
    start: "2025-02-01 00:00:00",
    end: "2025-05-01 00:00:00",
  });
  expect(filePeriod(await load("empty.csv", csv([])))).toBeNull();
});

test("the made-up data has some of everything", async () => {
  const files = await Promise.all(
    exampleFiles().map(({ name, text }) => load(name, text)),
  );
  const { files: checked, exports } = checkFiles(files);
  expect(checked.every(({ problem }) => problem === null)).toBe(true);
  expect(coveredPeriods(exports)).toHaveLength(2);

  const summary = summarize(exports);
  expect(summary.weeksCapped).toBeGreaterThan(10);
  expect(summary.modes.map(({ value }) => value).toSorted()).toEqual([
    "Bus",
    "Light Rail",
    "Subway",
  ]);
  // Only the one mistake that's there on purpose.
  expect(summary.weeklyCapCheck.differences).toMatchObject([
    { kind: "uncounted" },
  ]);
  const months = trends(summary, "month");
  expect(months.some(({ days }) => days === 0)).toBe(true);
  expect(months.some(({ days, isPartial }) => days > 0 && isPartial)).toBe(
    true,
  );
});
