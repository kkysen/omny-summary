import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { BrowserClosedError } from "../src/cli/browser.ts";
import { downloadPieces } from "../src/cli/download.ts";
import type { Reply, Site } from "../src/cli/omny-site.ts";
import type { PieceState } from "../src/cli/progress.ts";
import {
  allPieces,
  downloadUrl,
  historyParts,
  missingPieces,
  type Piece,
  pieceProblem,
} from "../src/core/download.ts";
import type { Export } from "../src/core/export.ts";
import {
  daysBetween,
  type LocalDate,
  type LocalTime,
} from "../src/core/time.ts";
import { bytes, omnyZip, readCsv, readOne, type TripRow } from "./exports.ts";

const NOW = "2026-06-10 15:00:00" as LocalTime;
const MADE = "2026-06-10T19:00:00Z";

function piece(from: string, until: string, fillsGap = true): Piece {
  return { from: from as LocalDate, until: until as LocalDate, fillsGap };
}

function exportOf(from: string, until: string, ...times: string[]) {
  const rows = times.map((time) => ({ time: `${time}:00`, fare: 300 }));
  return readOne(omnyZip({ from: until, to: from, made: MADE, rows }));
}

describe("historyParts", () => {
  const summaryOf = (exports: readonly Export[], now = NOW) => {
    const { parts, missing } = historyParts(exports, now);
    expect(parts.filter(({ kind }) => kind === "missing")).toHaveLength(
      missing,
    );
    return parts.map((part) =>
      part.kind === "missing"
        ? `missing ${part.piece.from}`
        : `${part.trips} from ${part.period.start.slice(0, 10)}`,
    );
  };

  test("everything is missing without files", () => {
    const { parts, missing, coveredDays } = historyParts([], NOW);
    expect(missing).toBe(missingPieces([], NOW).length);
    expect(parts).toHaveLength(missing);
    expect(coveredDays).toBe(0);
  });

  test("parts that arrived, were empty, and are missing, newest first", async () => {
    const exports = [
      await exportOf("2019-05-31", "2021-01-01"),
      await exportOf("2021-02-01", "2026-06-11", "2024-01-01 08:00"),
      // It's inside the one above.
      await exportOf("2023-12-01", "2024-02-01", "2024-01-01 08:00"),
    ];
    expect(summaryOf(exports)).toEqual([
      "1 from 2021-02-01",
      "missing 2020-12-31",
      "0 from 2019-05-31",
    ]);
    const { coveredDays, totalDays } = historyParts(exports, NOW);
    expect(totalDays - coveredDays).toBe(31);
  });

  test("two of the same file are one part", async () => {
    const all = await exportOf("2019-05-31", "2026-06-11", "2024-01-01 08:00");
    expect(summaryOf([all, all])).toEqual(["1 from 2019-05-31"]);
  });

  test("the newest part is missing again the next day", async () => {
    const all = await exportOf("2019-05-31", "2026-06-11", "2024-01-01 08:00");
    expect(summaryOf([all], "2026-06-11 09:00:00" as LocalTime)).toEqual([
      "missing 2026-06-03",
      "1 from 2019-05-31",
    ]);
  });
});

describe("missingPieces", () => {
  test("everything, newest first", () => {
    const pieces = missingPieces([], NOW);
    expect(pieces[0]).toEqual(piece("2025-06-11", "2026-06-11", false));
    expect(pieces.at(-1)?.from).toBe("2019-05-31" as LocalDate);
    for (const [i, { from, until }] of pieces.entries()) {
      expect(daysBetween(from, until)).toBeWithin(1, 366);
      const older = pieces[i + 1];
      expect(older ? daysBetween(from, older.until) : 1).toBe(1);
    }
  });

  test("the pieces left stay the same as others arrive, in any order", async () => {
    const all = missingPieces([], NOW);
    for (const order of [all, all.toReversed(), [...all.slice(3), ...all]]) {
      const exports: Export[] = [];
      const arrived = new Set<string>();
      for (const { from, until } of order.slice(0, all.length - 1)) {
        exports.push(await exportOf(from, until));
        arrived.add(from);
        const left = all.filter((piece) => !arrived.has(piece.from));
        const missing = missingPieces(exports, NOW);
        const older = ({ fillsGap }: Piece) => fillsGap;
        expect(missing.filter(older)).toEqual(left.filter(older));
      }
    }
  });

  test("only the last week, if the rest is covered", async () => {
    const all = await exportOf("2019-05-31", "2026-06-11", "2024-01-01 08:00");
    expect(missingPieces([all], NOW)).toEqual([
      piece("2026-06-03", "2026-06-11", false),
    ]);
  });

  test("gaps, and pieces without trips count as covered", async () => {
    const exports = [
      await exportOf("2019-05-31", "2021-01-01"),
      await exportOf("2021-02-01", "2026-06-11", "2024-01-01 08:00"),
    ];
    expect(missingPieces(exports, NOW)).toEqual([
      piece("2026-06-03", "2026-06-11", false),
      piece("2020-12-31", "2021-02-03"),
    ]);
  });

  test("a .csv only covers its trips", async () => {
    const rows = ["2019-05-31", "2026-06-01"].map((day) => ({
      time: `${day} 00:00:00`,
      fare: 275,
    }));
    expect(missingPieces([await readCsv(rows)], NOW)).toEqual([
      piece("2026-05-25", "2026-06-11", false),
    ]);
    expect(missingPieces([await readCsv([])], NOW)).toEqual(
      missingPieces([], NOW),
    );
  });
});

test("allPieces only fills gaps in what the exports cover", async () => {
  expect(allPieces([], NOW)).toEqual(missingPieces([], NOW));
  const exports = [
    await exportOf("2019-05-31", "2021-01-01"),
    await exportOf("2021-02-01", "2026-06-11", "2024-01-01 08:00"),
  ];
  const pieces = allPieces(exports, NOW);
  expect(pieces).toHaveLength(missingPieces([], NOW).length);
  expect(pieces.filter(({ fillsGap }) => fillsGap)).toEqual([
    piece("2020-06-17", "2021-06-17"),
  ]);
});

test("downloadUrl uses New York's offset on each day", () => {
  const url = new URL(downloadUrl(piece("2025-08-01", "2025-12-24")));
  expect(url.origin + url.pathname).toBe(
    "https://omny.info/download-history/csv/Trips",
  );
  expect(Object.fromEntries(url.searchParams)).toEqual({
    "historyFilters[dateMode]": "DATE_RANGE",
    "historyFilters[startDateTime]":
      "2025-08-01T00:00:00-04:00[America/New_York]",
    "historyFilters[endDateTime]":
      "2025-12-24T00:00:00-05:00[America/New_York]",
  });
  // Daylight saving time starts and ends later in these days.
  const switches = downloadUrl(piece("2026-03-08", "2026-11-01"));
  expect(decodeURIComponent(switches)).toContain("03-08T00:00:00-05:00");
  expect(decodeURIComponent(switches)).toContain("11-01T00:00:00-04:00");
});

test("pieceProblem", async () => {
  const newest = piece("2026-01-01", "2026-06-11", false);
  const older = piece("2025-01-01", "2026-01-02");
  const right = await exportOf("2026-01-01", "2026-06-11");
  expect(pieceProblem(newest, [right], NOW)).toBeNull();
  expect(
    pieceProblem(older, [await exportOf("2025-01-01", "2026-01-02")], NOW),
  ).toBeNull();
  // Such as if OMNY starts limiting how far back it goes.
  expect(
    pieceProblem(older, [await exportOf("2025-06-01", "2026-01-02")], NOW),
  ).toContain("other dates: 2025-06-01");
  expect(
    pieceProblem(older, [await exportOf("2025-01-01", "2025-06-01")], NOW),
  ).toContain("other dates");
  expect(pieceProblem(newest, [await readCsv([])], NOW)).toContain("doesn't");
  expect(pieceProblem(newest, [right, right], NOW)).toContain("2 exports");
});

describe("downloadPieces", () => {
  const PIECES = [
    piece("2026-01-01", "2026-06-11", false),
    piece("2025-01-01", "2026-01-02"),
    piece("2024-01-02", "2025-01-02"),
  ];
  const ROWS: TripRow[] = [
    { time: "2026-02-01 08:00:00", fare: 300 },
    { time: "2026-01-01 08:00:00", fare: 290 },
    { time: "2025-05-01 08:00:00", fare: 290 },
  ];
  let folder: string;

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), "omny-test-"));
  });
  afterEach(() => rm(folder, { recursive: true }));

  function answer(url: string): Reply {
    const params = new URL(url).searchParams;
    const day = (name: string) =>
      params.get(`historyFilters[${name}]`)?.slice(0, 10) ?? "";
    const [to, from] = [day("startDateTime"), day("endDateTime")];
    const rows = ROWS.filter(({ time }) => time >= to && time < from);
    return { kind: "file", bytes: omnyZip({ from, to, made: MADE, rows }) };
  }

  /** Answer with these first, and then correctly. */
  async function run(
    first: (Reply | Error)[],
    kept: Export[] = [],
    pieces = PIECES,
  ) {
    const states: string[] = [];
    const slept: number[] = [];
    let signIns = 0;
    const site: Site = {
      download(url) {
        const next = first.shift() ?? answer(url);
        return next instanceof Error
          ? Promise.reject(next)
          : Promise.resolve(next);
      },
      waitForSignIn() {
        signIns++;
        return Promise.resolve();
      },
      signInHelp: "",
      note: null,
      close: () => Promise.resolve(),
    };
    const result = await downloadPieces({
      site,
      folder,
      pieces,
      kept,
      names: new Set(),
      report: (piece, state: PieceState) =>
        states.push(`${pieces.indexOf(piece)} ${state.kind}`),
      now: () => NOW,
      sleep: (ms) => {
        slept.push(ms);
        return Promise.resolve();
      },
    });
    const files = (await readdir(folder)).sort();
    return { result, states, slept, signIns, files };
  }

  const FAILED: Reply = { kind: "failed", reason: "oops", canRetry: true };
  const NAMES = [
    "trip_history 2024-01-02 to 2025-01-01 (no trips).zip",
    "trip_history 2025-05-01 to 2026-01-01.zip",
    "trip_history 2026-01-01 to 2026-02-01.zip",
  ];

  test("saves every piece", async () => {
    const { result, states, files } = await run([]);
    expect(result).toEqual({ files: 3, newTrips: 3, problems: [] });
    expect(files).toEqual(NAMES);
    expect(states).toEqual([
      "0 downloading",
      "0 done",
      "1 downloading",
      "1 done",
      "2 downloading",
      "2 empty",
    ]);
  });

  test("retries, waiting longer each time", async () => {
    const page: Reply = { kind: "file", bytes: bytes("<html></html>") };
    const partial: Reply = { kind: "file", bytes: bytes("PK\x03\x04 oops") };
    const { result, slept, files } = await run([FAILED, page, partial]);
    expect(result.problems).toEqual([]);
    expect(slept).toEqual([2_000, 10_000, 30_000]);
    expect(files).toEqual(NAMES);
  });

  test("one failed piece doesn't stop the others", async () => {
    const { result, files } = await run([FAILED, FAILED, FAILED, FAILED]);
    expect(result.problems).toEqual([
      "Jan 01, 2026 to Jun 10, 2026: oops, after 4 tries",
    ]);
    expect(files).toEqual(NAMES.slice(0, 2));
  });

  test("doesn't retry what won't work", async () => {
    const { result, slept } = await run([{ ...FAILED, canRetry: false }]);
    expect(result.problems).toEqual(["Jan 01, 2026 to Jun 10, 2026: oops"]);
    expect(slept).toEqual([]);
  });

  test("a trip that doesn't match the ones already there", async () => {
    const reference = "REF CARD-A 2026-02-01 08:00:00";
    const row = { time: "2023-01-01 08:00:00", fare: 275, reference };
    const { result, files } = await run([], [await readCsv([row])]);
    expect(result.problems[0]).toContain("doesn't match the exports");
    expect(files).toEqual(NAMES.slice(0, 2));
  });

  test("continues after signing in, even if it's checked too early", async () => {
    const out: Reply = { kind: "signed-out" };
    const { result, signIns, slept, files } = await run([out, out]);
    expect(result.problems).toEqual([]);
    expect({ signIns, slept }).toEqual({ signIns: 2, slept: [] });
    expect(files).toEqual(NAMES);
  });

  test("keeps what it has if the browser is closed", async () => {
    const [newest] = PIECES;
    const first = answer(downloadUrl(newest ?? piece("", "")));
    const { result, files } = await run([first, new BrowserClosedError("Bye")]);
    expect(result.problems).toEqual(["Bye, with 2 of 3 downloads left"]);
    expect(files).toEqual(NAMES.slice(2));
  });

  test("doesn't save the newest piece again without new trips", async () => {
    const kept = [await readCsv(ROWS)];
    const { result, files } = await run([], kept, PIECES.slice(0, 1));
    expect(result).toEqual({ files: 0, newTrips: 0, problems: [] });
    expect(files).toEqual([]);
  });
});
