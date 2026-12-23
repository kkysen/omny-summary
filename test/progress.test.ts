import { expect, test } from "bun:test";

import { Progress } from "../src/cli/progress.ts";
import type { Piece } from "../src/core/download.ts";
import type { LocalDate } from "../src/core/time.ts";

const NEWEST: Piece = {
  from: "2025-06-11" as LocalDate,
  until: "2026-06-11" as LocalDate,
  fillsGap: false,
};
const OLDER: Piece = {
  from: "2024-06-12" as LocalDate,
  until: "2025-06-12" as LocalDate,
  fillsGap: true,
};

function start(width: number | null) {
  let written = "";
  let now = 0;
  const progress = new Progress(
    [NEWEST, OLDER],
    "Sign in to OMNY",
    null,
    { width, color: false },
    (text) => {
      written += text;
    },
    () => now,
  );
  return {
    progress,
    written: () => written,
    wait: (ms: number) => {
      now += ms;
    },
  };
}

test("each state", () => {
  const { progress, wait } = start(80);
  expect(progress.lines()).toEqual([
    "Downloading from OMNY",
    `  ${"░".repeat(30)}  0 of 2`,
    "",
    "  · Jun 11, 2025 to Jun 10, 2026  waiting",
    "  · Jun 12, 2024 to Jun 11, 2025  waiting",
  ]);
  progress.report(NEWEST, { kind: "downloading" });
  wait(65_000);
  progress.report(NEWEST, { kind: "done", trips: 1200, added: 1 });
  progress.report(OLDER, { kind: "downloading" });
  progress.report(OLDER, { kind: "retrying", reason: "oops", at: 66_500 });
  expect(progress.lines().slice(1)).toEqual([
    `  ${"█".repeat(15)}${"░".repeat(15)}  1 of 2`,
    "",
    "  ✓ Jun 11, 2025 to Jun 10, 2026  1,200 trips, 1 new (1m 5s)",
    "  ⠋ Jun 12, 2024 to Jun 11, 2025  retrying in 2s: oops",
  ]);
  progress.report(OLDER, { kind: "signing-in" });
  expect(progress.lines().at(-1)).toContain("Sign in to OMNY");
});

test("lines never wrap, and the cursor comes back", () => {
  const { progress, written } = start(30);
  progress.start();
  progress.report(NEWEST, {
    kind: "failed",
    reason: "a long reason ".repeat(9),
  });
  progress.stop();
  for (const line of written().split("\n")) {
    expect(Bun.stringWidth(line)).toBeLessThanOrEqual(30);
  }
  expect(written()).toEndWith("\x1b[?25h");
});

test("a line for each change if it isn't a terminal", () => {
  const { progress, written, wait } = start(null);
  progress.start();
  progress.report(NEWEST, { kind: "downloading" });
  wait(2_000);
  progress.report(NEWEST, { kind: "empty" });
  progress.stop();
  expect(written()).toBe(
    "Jun 11, 2025 to Jun 10, 2026: downloading (0s)\n" +
      "Jun 11, 2025 to Jun 10, 2026: no trips (2s)\n",
  );
});
