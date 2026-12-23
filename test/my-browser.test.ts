import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { InputError } from "../src/cli/errors.ts";
import { MyBrowser } from "../src/cli/my-browser.ts";
import { bytes } from "./exports.ts";

let folder: string;
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "omny-test-"));
});
afterEach(() => rm(folder, { recursive: true }));

const save = (name: string, text: string) =>
  Bun.write(join(folder, name), text);

test("only uses new exports, once each", async () => {
  await save("trip_history.zip", "old");
  const opened: string[] = [];
  const site = await MyBrowser.start(
    folder,
    (url) => {
      opened.push(url);
      if (url === "a") {
        void save("trip_history (1).zip.crdownload", "partial");
        void save("other.zip", "other");
        void save("trip_history (1).zip", "new");
      } else if (url === "b") {
        void utimes(join(folder, "trip_history (1).zip"), 1, 1);
      } else if (url === "c") {
        // Some browsers write over the old one.
        void save("trip_history.zip", "changed");
      }
    },
    400,
  );
  expect(await site.download("a")).toEqual({
    kind: "file",
    bytes: bytes("new"),
  });
  expect(await site.download("b")).toMatchObject({
    kind: "failed",
    canRetry: true,
  });
  expect(await site.download("c")).toEqual({
    kind: "file",
    bytes: bytes("changed"),
  });
  expect(opened).toEqual(["a", "b", "c"]);
});

test("a downloads folder that isn't there", async () => {
  const missing = MyBrowser.start(join(folder, "missing"), () => {});
  await expect(missing).rejects.toThrow(InputError);
});
