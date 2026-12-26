/** Tests of the built website in a real browser. */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { FARE_CAP_PRESETS } from "../src/core/fare-cap.ts";
import { csv, omnyZip } from "./exports.ts";

let dir: string;
let server: Bun.Server<undefined>;
let view: Bun.WebView;
/** The path of everything the page asked for. */
const requests: string[] = [];

const ZIP = omnyZip({
  from: "2025-05-10",
  to: "2025-03-01",
  rows: [
    { time: "2025-05-04 12:30:00", fare: 290, mode: "Bus" },
    { time: "2025-03-03 08:05:00", fare: 290 },
    { time: "2025-03-03 08:00:00", fare: 290 },
  ],
});

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "omny-web-test-"));
  const build = Bun.spawn(["bun", "run", "build", "--outdir", dir], {
    cwd: join(import.meta.dir, ".."),
    stdout: "ignore",
    stderr: "pipe",
  });
  if ((await build.exited) !== 0) {
    throw new Error(await build.stderr.text());
  }
  server = Bun.serve({
    port: 0,
    // GitHub Pages has the website in a folder, so its links have to be relative.
    fetch: (request) => {
      const { pathname } = new URL(request.url);
      requests.push(pathname);
      const name = pathname.replace(/^\/omny-summary\//, "") || "index.html";
      return new Response(Bun.file(join(dir, name)));
    },
  });
  // Never use a browser that's already open, since it could be the user's own.
  view = new Bun.WebView({
    backend: { type: "chrome", url: false },
    width: 1000,
    height: 800,
  });
  await load();
}, 30_000);

afterAll(async () => {
  view?.close();
  await server?.stop(true);
  await rm(dir, { recursive: true });
});

/** Without anything remembered from before. */
async function load(): Promise<void> {
  // Leaving the page stops anything that it's still saving.
  await view.navigate("about:blank");
  await view.cdp("Storage.clearDataForOrigin", {
    origin: server.url.origin,
    storageTypes: "indexeddb",
  });
  await reload();
}

async function reload(): Promise<void> {
  await view.navigate(`${server.url.href}omny-summary/`);
  await waitFor("document.querySelector('h1') !== null");
}

async function waitFor(condition: string): Promise<void> {
  const end = Date.now() + 3000;
  while (!(await view.evaluate<boolean>(condition))) {
    if (Date.now() > end) {
      throw new Error(`never true: ${condition}\n${await pageText()}`);
    }
    await Bun.sleep(20);
  }
}

function pageText(): Promise<string> {
  return view.evaluate<string>("document.body.innerText");
}

async function waitForText(text: string): Promise<void> {
  await waitFor(`document.body.innerText.includes(${JSON.stringify(text)})`);
}

function clickButton(name: string): Promise<unknown> {
  return view.evaluate(
    `[...document.querySelectorAll("button")]
      .find((button) => button.textContent === ${JSON.stringify(name)}).click()`,
  );
}

function chooseUnit(name: string): Promise<unknown> {
  return view.evaluate(
    `[...document.querySelectorAll("label:has([name=unit])")]
      .find((label) => label.textContent === ${JSON.stringify(name)}).click()`,
  );
}

async function drop(files: Record<string, string | Uint8Array>): Promise<void> {
  const encoded = Object.entries(files).map(([name, contents]) => [
    name,
    Buffer.from(contents).toBase64(),
  ]);
  await view.evaluate(`(() => {
    const dataTransfer = new DataTransfer();
    for (const [name, contents] of ${JSON.stringify(encoded)}) {
      dataTransfer.items.add(new File([Uint8Array.fromBase64(contents)], name));
    }
    const init = { dataTransfer, bubbles: true, cancelable: true };
    document.body.dispatchEvent(new DragEvent("drop", init));
  })()`);
}

function activeLabel(): Promise<string | null> {
  return view.evaluate<string | null>(
    "document.activeElement.getAttribute('aria-label')",
  );
}

test("dropping in files shows the summary, and lists the bad ones", async () => {
  await drop({ "a.zip": ZIP, "page.csv": "<html></html>", "copy.zip": ZIP });
  await waitForText("Added 2 files. Skipped 1 file that you already added.");
  const text = await pageText();
  expect(text).toContain("is a web page, not an export");
  expect(text).toContain("Mar 01, 2025 to May 10, 2025");
  expect(text).toContain("$8.70");
  expect(text).toContain("Weekly cap");
});

test("the arrow keys move between a graph's columns", async () => {
  await chooseUnit("By month");
  await view.evaluate(
    "document.querySelector('.column[tabindex=\"0\"]').focus()",
  );
  expect(await activeLabel()).toBe("May 2025, 1, Only 4 days of the month");
  await view.press("ArrowLeft");
  expect(await activeLabel()).toBe("Apr 2025, 0");
  await view.press("Home");
  expect(await activeLabel()).toBe("Mar 2025, 2, Only 29 days of the month");
  expect(
    await view.evaluate<string>("document.querySelector('.tooltip').innerText"),
  ).toContain("Mar 2025");
  await view.press("Escape");
  await waitFor("document.querySelector('.tooltip') === null");
});

test("files are remembered unless that's turned off", async () => {
  const toggle = () =>
    view.evaluate("document.querySelector('.remember input').click()");
  await load();
  await drop({ "a.zip": ZIP });
  await waitForText("Added 1 file.");
  await drop({ "b.csv": csv([{ time: "2025-06-01 08:00:00", fare: 290 }]) });
  await waitForText("b.csv");
  await Bun.sleep(100);
  await reload();
  await waitForText("a.zip");
  await waitForText("b.csv");

  // It stays off, even for new files.
  await toggle();
  await waitForText("You'd have to add them again each time.");
  await Bun.sleep(100);
  for (let i = 0; i < 2; i++) {
    await reload();
    await waitForText("You'd have to add them again each time.");
    expect(await pageText()).not.toContain("a.zip");
    await drop({ "a.zip": ZIP });
    await waitForText("Added 1 file.");
    await Bun.sleep(100);
  }

  // Turning it on again saves what's there.
  await toggle();
  await waitForText("It deletes the saved copy.");
  await Bun.sleep(100);
  await reload();
  await waitForText("a.zip");
});

test("files that are added right away don't replace the remembered ones", async () => {
  await load();
  await drop({ "a.zip": ZIP });
  await waitForText("Added 1 file.");
  await Bun.sleep(100);
  await reload();
  await drop({ "b.csv": csv([{ time: "2025-06-01 08:00:00", fare: 290 }]) });
  await waitForText("a.zip");
  await waitForText("b.csv");
  await Bun.sleep(100);
  await reload();
  await waitForText("a.zip");
  await waitForText("b.csv");
});

test("downloads are listed until their files are added", async () => {
  await load();
  const count = () =>
    view.evaluate<number>("document.querySelectorAll('a.button').length");
  const before = await count();
  expect(before).toBeGreaterThan(6);
  expect(await pageText()).toContain(`${before} downloads left.`);
  const href = await view.evaluate<string>(
    "document.querySelectorAll('a.button')[1].href",
  );
  const { origin, searchParams } = new URL(href);
  expect(origin).toBe("https://omny.info");
  const dateOf = (name: string) =>
    searchParams.get(`historyFilters[${name}DateTime]`)?.slice(0, 10) ?? "";

  // Don't open it, since the tests can't use the real site.
  await view.evaluate(`(() => {
    const link = document.querySelectorAll("a.button")[1];
    link.addEventListener("click", (event) => event.preventDefault());
    link.click();
  })()`);
  await waitForText("Waiting for you to add its file");
  await drop({ "error.zip": "<html></html>" });
  await waitForText("is a web page, not an export");
  expect(await count()).toBe(before);

  const [from, until] = [dateOf("start"), dateOf("end")];
  await drop({ "b.zip": omnyZip({ from: until, to: from, rows: [] }) });
  await waitForText("Added, with no trips");
  await waitForText(`${before - 1} downloads left.`);

  // Only the newest one overlaps, and its row says why.
  const rows = await view.evaluate<string[]>(
    "[...document.querySelectorAll('[aria-label=\"Your history\"] tbody tr')].map((row) => row.innerText)",
  );
  const why = rows.map((row) => row.includes("Overlaps your files by a week"));
  expect(why).toEqual(rows.map((_, i) => i === 0));
});

test("fares and caps can be changed, and are in the address", async () => {
  await load();
  await clickButton("Try it with made-up data");
  await waitForText("Try other fares and caps");
  const costs = () =>
    view.evaluate<string>(
      "document.querySelector('[aria-label=\"Fares and caps\"]').innerText",
    );
  const type = (label: string, value: string) =>
    view.evaluate(`(() => {
      const field = [...document.querySelectorAll("label.field")]
        .find((field) => field.innerText.startsWith(${JSON.stringify(label)}));
      const input = field.querySelector("input, select");
      input.value = ${JSON.stringify(value)};
      const name = input.localName === "select" ? "change" : "input";
      input.dispatchEvent(new Event(name, { bubbles: true }));
    })()`);
  const address = () => view.evaluate<string>("location.hash");

  expect(await address()).toBe("");
  await clickButton("Change");
  await type("Cap ($)", "20.50");
  await waitForText("$2.90 fare, $20.50/7 days");
  const before = await costs();
  // Nothing changes while it's empty.
  await type("Cap ($)", "");
  await Bun.sleep(50);
  expect(await costs()).toBe(before);

  await type("Compare another", "3");
  await waitForText("Real fares, no cap");
  await waitFor("location.hash.includes('no+cap')");
  expect(decodeURIComponent(await address()).replaceAll("+", " ")).toBe(
    "#cap=$20.50/7 days at $2.90&cap=$132/30 days at $2.90&cap=$132/month&cap=$35/7 days at $3.00&cap=no cap",
  );

  // The same link shows the same choices, but none of the files.
  const link = await view.evaluate<string>("location.href");
  const shown = await costs();
  await view.navigate("about:blank");
  await view.navigate(link);
  await waitFor("document.querySelector('h1') !== null");
  expect(await pageText()).not.toContain("example 1.csv");
  await clickButton("Try it with made-up data");
  await waitForText("Try other fares and caps");
  expect(await costs()).toBe(shown);

  // Each one has its own button, so the last is the one added.
  await view.evaluate(
    "[...document.querySelectorAll('.option button')].at(-1).click()",
  );
  await waitFor("!location.hash.includes('no+cap')");

  // A calendar month has no number of days to change.
  await type("Compare another", String(FARE_CAP_PRESETS.length + 1));
  await waitForText("$3 fare, $135/month");
  expect(await costs()).toContain("46 rides in a calendar month");
  await type("Cap ($)", "99");
  await waitForText("$3 fare, $99/month");
  expect(await costs()).not.toContain("Days");
  await view.evaluate(
    "[...document.querySelectorAll('.option button')].at(-1).click()",
  );
  await waitFor("!location.hash.includes('99')");

  await view.evaluate(`(() => {
    const slider = document.querySelector("[type=range]");
    slider.value = "-50";
    slider.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await waitForText("This is only an estimate.");
  await waitFor("location.hash.includes('rides=-50')");
});

test("weeks can be graphed, starting on any day", async () => {
  await load();
  await clickButton("Try it with made-up data");
  await waitForText("Over time");
  const last = () =>
    view.evaluate<string>(
      "document.querySelector('.column[tabindex=\"0\"]').getAttribute('aria-label')",
    );
  const chooseWeeks = (value: string) =>
    view.evaluate(`(() => {
      const weeks = document.querySelector(".day-choice");
      weeks.value = ${JSON.stringify(value)};
      weeks.dispatchEvent(new Event("change", { bubbles: true }));
    })()`);

  // The weeks that OMNY counted are the default.
  await waitForText("the weeks that OMNY counted");
  const capWeek = await last();
  expect(capWeek).toStartWith("Dec 01, 2026, ");
  await chooseWeeks("0");
  await waitFor("location.hash === '#week=monday'");
  expect(await last()).toStartWith("Nov 30, 2026, ");
  await chooseWeeks("6");
  await waitFor("location.hash === '#week=sunday'");
  expect(await last()).toStartWith("Nov 29, 2026, ");
  await chooseWeeks("cap");
  await waitFor("location.hash === ''");
  expect(await last()).toBe(capWeek);
  await view.evaluate(
    "document.querySelectorAll('details').forEach((details) => { details.open = true; })",
  );
  expect(await pageText()).toContain("Each week of the cap");
});

test("days can be graphed, starting with the newest ones", async () => {
  await load();
  await clickButton("Try it with made-up data");
  await waitForText("Over time");
  await chooseUnit("By day");
  await waitForText("to Dec 05, 2026. Drag a graph to move.");
  const main = () =>
    view.evaluate<string[]>(
      "[...document.querySelector('.chart').querySelectorAll('.column')].map((column) => column.getAttribute('aria-label'))",
    );
  const days = await main();
  // Each has a pixel, beside the axis.
  const width = await view.evaluate<number>(
    "document.querySelector('.chart svg').width.baseVal.value",
  );
  expect(days).toHaveLength(width - 60);
  const paths = await view.evaluate<string[]>(
    "[...document.querySelector('.chart').querySelectorAll('.column path')].map((path) => path.getAttribute('d'))",
  );
  for (const path of paths) {
    expect(path).toMatch(/^M\d+ 160V/);
  }
  expect(days.at(-1)).toStartWith("Dec 05, 2026, ");
  const labels = () =>
    view.evaluate<string[]>(
      "[...document.querySelector('.chart').querySelectorAll('.label')].map((label) => label.textContent)",
    );
  expect((await labels()).slice(-3)).toEqual(["2024", "2025", "2026"]);

  // Once there's room, each day has its number.
  for (let i = 0; i < 8; i++) {
    await clickButton("+");
  }
  await waitFor(
    "document.querySelector('.chart').querySelectorAll('.column').length < 30",
  );
  expect((await labels()).slice(-4)).toEqual([
    "4",
    "5",
    "Nov 2026",
    "Dec 2026",
  ]);

  await clickButton("Show all");
  await waitForText("Or pinch a graph");
  expect((await main()).length).toBeGreaterThan(1000);

  // Wrapped uses the same hour.
  await view.evaluate(`(() => {
    const hour = document.querySelector(".hour-choice");
    hour.value = "4";
    hour.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  await waitFor("location.hash === '#day=4'");
  expect((await main()).at(-1)).toEndWith(", Only part of the day");
  const { text } = await savedBy(
    `${labeled("Save Rides by Day as SVG")}.click()`,
  );
  expect(text).toContain(">A day starts at 4 AM, so earlier rides");
  await waitFor(`${IMAGE}.textContent.includes("A day starts at 4 AM")`);

  // Without exact dates, days can't be on the image either.
  await waitFor(`${IMAGE}.textContent.includes("Rides by Day")`);
  await checkImage("Exact dates");
  await waitFor(`${IMAGE}.textContent.includes("Rides by Month")`);
  await waitForText("since days show when you were away");
});

test("the graphs zoom in and move together", async () => {
  await load();
  await clickButton("Try it with made-up data");
  await waitForText("Over time");
  const counts = () =>
    view.evaluate<number[]>(
      "[...document.querySelectorAll('.chart svg')].map((svg) => svg.querySelectorAll('.column').length)",
    );
  const names = () =>
    view.evaluate<string[]>(
      "[...document.querySelector('.chart').querySelectorAll('.column')].map((column) => column.getAttribute('aria-label').split(', ').slice(0, 2).join(', '))",
    );
  const [all = 0] = await counts();
  expect(all).toBeGreaterThan(100);
  const lastName = (await names()).at(-1);

  await clickButton("+");
  await waitForText("Drag a graph to move.");
  const [fewer = 0, ...others] = await counts();
  expect(fewer).toBe(Math.round(all / 1.6));
  expect(new Set(others)).toEqual(new Set([fewer]));
  // It stays at the newest ones.
  expect((await names()).at(-1)).toBe(lastName);

  // The page doesn't zoom too.
  const isPrevented = await view.evaluate<boolean>(`(() => {
    const svg = document.querySelector(".chart svg");
    const { left, width } = svg.getBoundingClientRect();
    return !svg.dispatchEvent(new WheelEvent("wheel", {
      ctrlKey: true, deltaY: -100, clientX: left + width / 2, bubbles: true, cancelable: true,
    }));
  })()`);
  expect(isPrevented).toBe(true);
  await waitFor(
    `document.querySelectorAll("section > .charts > .chart:first-child .column").length < ${fewer}`,
  );
  expect((await names()).at(-1)).not.toBe(lastName);

  // The arrow keys go past the edge.
  const [firstName = ""] = await names();
  await view.evaluate("document.querySelector('.chart .column').focus()");
  await view.press("ArrowLeft");
  await waitFor(
    `!document.activeElement.getAttribute("aria-label").startsWith(${JSON.stringify(firstName)})`,
  );
  expect((await names())[0]).toBe(
    (await activeLabel())?.split(", ").slice(0, 2).join(", "),
  );
  await view.press("End");
  await waitFor(
    `document.activeElement.getAttribute("aria-label").startsWith(${JSON.stringify(lastName)})`,
  );

  // Dragging moves to earlier ones.
  await view.evaluate("document.activeElement.blur()");
  const { x, y } = await view.evaluate<{ x: number; y: number }>(`(() => {
    const svg = document.querySelector(".chart svg");
    svg.scrollIntoView({ block: "center" });
    const { left, top, width, height } = svg.getBoundingClientRect();
    return { x: left + width / 2, y: top + height / 2 };
  })()`);
  const mouse = (type: string, x: number, buttons: number) =>
    view.cdp("Input.dispatchMouseEvent", {
      type,
      x,
      y,
      buttons,
      button: type === "mouseMoved" ? "none" : "left",
      clickCount: type === "mouseMoved" ? 0 : 1,
    });
  await mouse("mousePressed", x, 1);
  await mouse("mouseMoved", x + 100, 1);
  await mouse("mouseMoved", x + 200, 1);
  await mouse("mouseReleased", x + 200, 0);
  await waitFor(
    `![...document.querySelectorAll("section > .charts > .chart:first-child .column")].at(-1).getAttribute("aria-label").startsWith(${JSON.stringify(lastName)})`,
  );

  await clickButton("Show all");
  await waitFor(
    `document.querySelectorAll("section > .charts > .chart:first-child .column").length === ${all}`,
  );
});

interface Saved {
  readonly name: string;
  readonly text: string;
  /** In pixels, or `null` if it isn't an image. */
  readonly size: readonly [number, number] | null;
}

/** What `click` saves, without the browser really downloading it. */
async function savedBy(click: string): Promise<Saved> {
  await view.evaluate(`(() => {
    delete window.saved;
    const { createObjectURL } = URL;
    const { click } = HTMLAnchorElement.prototype;
    let blob;
    URL.createObjectURL = (made) => {
      blob = made;
      return createObjectURL.call(URL, made);
    };
    HTMLAnchorElement.prototype.click = async function () {
      URL.createObjectURL = createObjectURL;
      HTMLAnchorElement.prototype.click = click;
      const isPng = blob.type === "image/png";
      const bitmap = isPng ? await createImageBitmap(blob) : null;
      window.saved = {
        name: this.download,
        text: isPng ? "" : await blob.text(),
        size: bitmap && [bitmap.width, bitmap.height],
      };
    };
    ${click};
  })()`);
  await waitFor("window.saved !== undefined");
  return view.evaluate<Saved>("window.saved");
}

function labeled(label: string): string {
  return `document.querySelector(${JSON.stringify(`[aria-label="${label}"]`)})`;
}

test("a graph can be saved as it is", async () => {
  await load();
  await clickButton("Try it with made-up data");
  await waitForText("Over time");
  await clickButton("+");
  await waitForText("Drag a graph to move.");
  const columns = await view.evaluate<number>(
    "document.querySelector('.chart').querySelectorAll('.column path').length",
  );
  const save = (type: string) =>
    savedBy(`${labeled(`Save Rides by Week as ${type}`)}.click()`);
  const svg = await save("SVG");
  expect(svg.name).toBe("omny-rides-by-week.svg");
  expect(svg.text).toContain(">Rides by Week</text>");
  expect(svg.text).toMatch(/>Weeks of \w+ \d\d, 202\d to Dec 01, 2026</);
  // Nothing that's out of view, or only for the page, is hidden in it.
  expect(svg.text.match(/V160Z"/g)).toHaveLength(columns);
  expect(svg.text).not.toMatch(/aria-|class=|role=|var\(|light-dark/);
  expect(svg.text).toMatch(/<path [^>]*fill="rgb/);

  // The logo is in the file, and the only link is to the website.
  expect(svg.text).toContain('id="cardShape"');
  expect(svg.text).toContain(" by Khyber Sen</text>");
  expect(svg.text.match(/href="[^#][^"]*"/g)).toEqual([
    'href="https://kkysen.github.io/omny-summary/"',
  ]);

  const png = await save("PNG");
  expect(png.name).toBe("omny-rides-by-week.png");
  expect(png.size?.[0]).toBeGreaterThanOrEqual(1280);
});

test("everything else can be saved too", async () => {
  await load();
  await clickButton("Try it with made-up data");
  await waitForText("Over time");
  const saveAll = async () => {
    await view.evaluate(
      "document.querySelectorAll('details').forEach((details) => { details.open = true; })",
    );
    const labels = await view.evaluate<string[]>(
      "[...document.querySelectorAll('.save button')].map((button) => button.getAttribute('aria-label')).filter((label) => label.endsWith('SVG'))",
    );
    const saved = new Map<string, string>();
    for (const label of labels) {
      const { text } = await savedBy(`${labeled(label)}.click()`);
      const title = label.replace(/^Save | as SVG$/g, "");
      expect(text).toContain(`>${title}</text>`);
      expect(text).not.toMatch(/oklab|NaN|class=|>Remove<|>Change</);
      saved.set(title, text);
    }
    expect(saved.size).toBe(labels.length);
    return saved;
  };
  const summary = await saveAll();
  for (const title of [
    ...["Each Week", "Money", "Weekly Cap", "Each Week of the Cap"],
    ...["When I Ride", "My Rides with Other Fares and Caps"],
    ...["Trips by Mode", "Trips by Product Type", "Trips by Fare"],
  ]) {
    expect(summary.has(title)).toBe(true);
  }
  const count = (text: string | undefined, part: string) =>
    (text ?? "").split(part).length - 1;
  // An hour of each day, and the background.
  expect(count(summary.get("When I Ride"), "<rect ")).toBeGreaterThan(24 * 7);
  expect(summary.get("Money")).toMatch(/>\$[\d,]+\.\d\d<\/text>/);

  await view.evaluate(
    "[...document.querySelectorAll('nav a')].find((a) => a.textContent === 'Wrapped').click()",
  );
  await waitForText("Your 2026");
  const wrapped = await saveAll();
  expect([...wrapped.keys()].sort()).toEqual([
    "My Rides in 2026",
    "Rides in Each Week of 2026",
    "When I Rode in 2026",
  ]);
  expect(count(wrapped.get("My Rides in 2026"), "<rect ")).toBeGreaterThan(365);
}, 20_000);

const IMAGE = "document.querySelector('.share .image')";

function checkImage(name: string): Promise<unknown> {
  return view.evaluate(
    `[...document.querySelectorAll(".share .checks label")]
      .find((label) => label.textContent.trim() === ${JSON.stringify(name)}).click()`,
  );
}

test("the summary can be saved as an image, without what's personal", async () => {
  await load();
  await clickButton("Try it with made-up data");
  await waitForText("Share your summary");
  const save = (type: string) =>
    savedBy(
      `[...document.querySelectorAll(".share button")].find((button) => button.textContent === "Save as ${type}").click()`,
    );
  const all = await save("SVG");
  expect(all.name).toBe("omny-summary.svg");
  for (const text of [
    "Feb 12, 2024 to Dec 05, 2026",
    "Paid by Week",
    "When I Ride",
    "Subway and Bus Rides with Other Fares and Caps",
    "What I paid for these rides",
  ]) {
    expect(all.text).toContain(`>${text}</text>`);
  }
  expect(all.text).toMatch(/>\$[\d,]+\.\d\d</);
  expect(all.text).toContain('id="cardShape"');
  expect(all.text.match(/href="[^#][^"]*"/g)).toEqual([
    'href="https://kkysen.github.io/omny-summary/"',
  ]);
  expect(all.text).not.toMatch(/aria-|class=|var\(|light-dark|EXAMPLE/);
  // The end of the card's number, but not in a coordinate.
  expect(all.text).not.toMatch(/>[^<]*1234/);
  const png = await save("PNG");
  expect(png.size?.[0]).toBe(1280);

  await checkImage("Dollar amounts");
  await checkImage("Exact dates");
  await checkImage("When you ride");
  await waitFor(`!${IMAGE}.textContent.includes("When I Ride")`);
  const { text } = await save("SVG");
  expect(text).toContain(">Feb 2024 to Dec 2026</text>");
  expect(text).toContain(">Rides by Month</text>");
  // Only the names of the other fares and caps have money.
  expect(text).not.toMatch(/>\$[\d,]+(\.\d\d)?</);
  expect(text).not.toMatch(/Paid|by Week|[A-Z][a-z]{2} \d\d, \d{4}/);
  expect(text).toMatch(/>\d+\.\d% (more|less)</);
});

test("half fares can be left off the image, with what would show them", async () => {
  await load();
  await drop({
    "half.csv": csv([
      { time: "2026-03-04 08:00:00", fare: 150 },
      { time: "2026-03-03 08:00:00", fare: 150 },
    ]),
  });
  await waitForText("Share your summary");
  const text = () => view.evaluate<string>(`${IMAGE}.textContent`);
  expect(await text()).toContain("saved by half fares");
  await checkImage("Fair Fares or Reduced Fare");
  await waitFor(`!${IMAGE}.textContent.includes("half fares")`);
  expect(await text()).not.toMatch(/\$|less|the same/);
  expect(
    await view.evaluate<string>(`${IMAGE}.getAttribute("aria-label")`),
  ).not.toMatch(/\$|half/);
});

test("the summary can be limited to some dates", async () => {
  await load();
  await clickButton("Try it with made-up data");
  await waitForText("Dates to count");
  const choose = (i: number, date: string) =>
    view.evaluate(`(() => {
      const input = document.querySelectorAll("[type=date]")[${i}];
      input.value = ${JSON.stringify(date)};
      input.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
  const dates = () =>
    view.evaluate<string>(
      "document.querySelector('[aria-label=Dates]').innerText",
    );
  expect(await dates()).toContain("Feb 12, 2024");
  const fields = () =>
    view.evaluate<string[]>(
      "[...document.querySelectorAll('[type=date]')].map(({ value }) => value)",
    );
  expect(await fields()).toEqual(["2024-02-12", "2026-12-05"]);
  // A year that's still being typed.
  await choose(0, "0002-03-01");
  expect(await dates()).toContain("Feb 12, 2024");
  await choose(0, "2026-03-01");
  await waitFor("location.hash === '#from=2026-03-01'");
  expect(await dates()).toContain("Mar 01, 2026");
  expect(await dates()).not.toContain("2025");
  await choose(1, "2026-03-31");
  await waitFor("location.hash === '#from=2026-03-01&to=2026-03-31'");
  expect(await dates()).toContain("Mar 31, 2026");
  await choose(1, "2026-02-01");
  await waitForText("The first date is after the last one");
  await choose(1, "");
  await waitFor("location.hash === '#from=2026-03-01'");
  await clickButton("All dates");
  await waitFor("location.hash === ''");
  expect(await fields()).toEqual(["2024-02-12", "2026-12-05"]);
  // The first date is the same as no limit.
  await choose(0, "2026-03-01");
  await waitFor("location.hash === '#from=2026-03-01'");
  await choose(0, "2024-02-12");
  await waitFor("location.hash === ''");
  expect(await dates()).toContain("Feb 12, 2024");
});

test("cards can be left out, which is remembered with the files", async () => {
  const rows = [
    { time: "2025-03-04 08:00:00", fare: 290, card: "MINE-1111" },
    { time: "2025-03-03 08:00:00", fare: 290, card: "MINE-1111" },
    { time: "2025-03-02 08:00:00", fare: 290, card: "THEIRS-2222" },
  ];
  const paid = () =>
    view.evaluate<string>("document.querySelector('.tile strong').innerText");
  const click = (selector: string) =>
    view.evaluate(
      `document.querySelector(${JSON.stringify(selector)}).click()`,
    );
  await load();
  await drop({ "a.csv": csv(rows) });
  await waitForText("Cards to count");
  expect(await paid()).toBe("3");
  await click(".cards label:nth-child(2) input");
  await waitFor("document.querySelector('.tile strong').innerText === '2'");
  await Bun.sleep(100);
  // Nothing from the files is in the address.
  expect(await view.evaluate<string>("location.hash")).toBe("");

  await reload();
  await waitForText("Cards to count");
  await waitFor("document.querySelector('.tile strong').innerText === '2'");
  await click(".cards label:nth-child(1) input");
  await waitForText("Every card is unchecked");
});

test("the week, the hours, and the message to OMNY", async () => {
  await load();
  await clickButton("Try it with made-up data");
  await waitForText("Rides are free now");
  expect(await pageText()).toContain("$35.00 of $35.00");
  await view.evaluate(
    "document.querySelector('.cell').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))",
  );
  await waitForText("Mon 12 AM: 0 rides");
  expect(
    await view.evaluate<string>(
      "document.querySelector('.message').textContent",
    ),
  ).toContain("not counted toward the capped week");
  // The browser doesn't allow it here without a real click, and then it has to say so.
  await clickButton("Copy a message to OMNY");
  await waitFor(
    "/Copied|didn't allow/.test(document.querySelector('.buttons [role=status]').innerText)",
  );
});

test("Wrapped is a page of its own, for any year", async () => {
  await load();
  await clickButton("Try it with made-up data");
  await waitForText("Try other fares and caps");
  await view.evaluate(
    "[...document.querySelectorAll('nav a')].find((a) => a.textContent === 'Wrapped').click()",
  );
  await waitForText("Your 2026");
  expect(await pageText()).not.toContain("Try other fares and caps");
  await view.evaluate(`(() => {
    const year = document.querySelector(".year-choice");
    year.value = "2025";
    year.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  await waitForText("Your exports are missing 49 days of 2025");
  await waitFor("location.hash === '#page=wrapped&year=2025'");

  await view.evaluate(`(() => {
    const hour = document.querySelector(".hour-choice");
    hour.value = "4";
    hour.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  await waitForText("where a day starts at 4 AM");
  await waitFor("location.hash === '#page=wrapped&year=2025&day=4'");

  // Nothing private is on the image unless it's turned on.
  const label = () =>
    view.evaluate<string>(
      "document.querySelector('canvas').getAttribute('aria-label')",
    );
  const pixels = () =>
    view.evaluate<string>("document.querySelector('canvas').toDataURL()");
  expect(await label()).not.toMatch(/\$|:\d\d|busiest day/);
  const before = await pixels();
  await view.evaluate(
    "document.querySelectorAll('.checks input').forEach((input) => input.click())",
  );
  await waitFor(
    "document.querySelector('canvas').getAttribute('aria-label').includes('$')",
  );
  expect(await label()).toMatch(/busiest day.*:\d\d/);
  expect(await pixels()).not.toBe(before);

  await view.evaluate("history.back()");
  await waitForText("Try other fares and caps");
});

test("the made-up data is replaced by the user's files", async () => {
  await load();
  await clickButton("Try it with made-up data");
  await waitForText("This is made-up data.");
  expect(await pageText()).toContain("example 1.csv");
  await drop({ "a.zip": ZIP });
  await waitForText("a.zip");
  expect(await pageText()).not.toContain("example 1.csv");
});

test.each([320, 390, 1000])(
  "nothing is wider than %d pixels",
  async (width) => {
    await load();
    await view.resize(width, 800);
    await clickButton("Try it with made-up data");
    await waitForText("This is made-up data.");
    await view.evaluate(
      "document.querySelectorAll('details').forEach((details) => { details.open = true; })",
    );
    await waitFor("document.querySelectorAll('.chart svg').length === 8");
    const pageWidth = () =>
      view.evaluate<number>("document.documentElement.scrollWidth");
    expect(await pageWidth()).toBeLessThanOrEqual(width);
    await view.evaluate("location.hash = '#page=wrapped'");
    await waitForText("Share it");
    expect(await pageWidth()).toBeLessThanOrEqual(width);
  },
);

test("the version shows its commit", async () => {
  const git = async (...args: string[]) =>
    (await Bun.$`git ${args}`.cwd(import.meta.dir).text()).trim();
  const count = await git("rev-list", "--count", "HEAD");
  await load();
  await waitForText(`v1.0.${count}`);
  const commit = await git("rev-parse", "HEAD");
  expect(await pageText()).not.toContain(commit.slice(0, 7));
  await view.evaluate("document.querySelector('.version summary').click()");
  await waitForText(`Commit ${commit.slice(0, 7)}`);
  expect(
    await view.evaluate<string>("document.querySelector('.version a').href"),
  ).toEndWith(`/omny-summary/commit/${commit}`);
  expect(
    await view.evaluate<string>(
      "document.querySelector('.version time').dateTime",
    ),
  ).toBe(await git("log", "-1", "--format=%cI"));
});

test("a page left open finds a new version, and reloads to it", async () => {
  await load();
  await view.evaluate("navigator.serviceWorker.ready.then(() => true)");
  await load();
  expect(await pageText()).not.toContain("New version available.");
  const cacheNames = () => view.evaluate<string[]>("caches.keys()");
  const before = await cacheNames();
  expect(before).toHaveLength(1);

  // Deploy another version.
  const page = Bun.file(join(dir, "index.html"));
  const worker = Bun.file(join(dir, "sw.js"));
  const [oldPage, oldWorker] = [await page.text(), await worker.text()];
  const newPage = oldPage.replace(/<title>.*<\/title>/, "<title>New</title>");
  const integrity = (text: string) =>
    `sha384-${new Bun.CryptoHasher("sha384").update(text).digest("base64")}`;
  const [oldName = ""] = before;
  const oldId = oldName.replace("omny-summary-", "");
  expect(oldWorker).toContain(integrity(oldPage));
  expect(oldWorker).toContain(oldId);
  await page.write(newPage);
  await worker.write(
    oldWorker
      .replace(integrity(oldPage), integrity(newPage))
      .replace(oldId, "new"),
  );

  await drop({ "a.zip": ZIP });
  await waitForText("Added 1 file.");
  await view.evaluate("document.dispatchEvent(new Event('visibilitychange'))");
  await waitForText("New version available.");
  expect(await pageText()).not.toContain("You'd have to add your files");
  expect(await view.evaluate<string>("document.title")).toBe("OMNY Summary");
  await clickButton("Reload");
  await waitFor("document.title === 'New'");
  await waitFor("document.querySelector('h1') !== null");
  await waitForText("a.zip");
  expect(await pageText()).not.toContain("New version available.");
  expect(await cacheNames()).toEqual(["omny-summary-new"]);
});

test("the page can't send anything, and only asked for its own files", async () => {
  const blocked = await view.evaluate<boolean>(
    "fetch(location.href).then(() => false, () => true)",
  );
  expect(blocked).toBe(true);
  for (const path of requests) {
    expect(path).toMatch(
      /^\/omny-summary\/(sw\.js|(index|icon)-\w+\.(js|css|svg))?$/,
    );
  }
});
