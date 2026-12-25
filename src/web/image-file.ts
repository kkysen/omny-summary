import { useState } from "preact/hooks";

import { canvasContext, create, drawElement, FONT } from "./drawing.ts";
import logo from "./icon.svg" with { type: "text" };

/** Where the images say that they're from. */
export const SITE = "kkysen.github.io/omny-summary";
export const AUTHOR = "by Khyber Sen";

/** What the page's CSS sets, which has to be in the file itself. */
const STYLES: Partial<Record<string, readonly string[]>> = {
  text: ["fill", "font-size", "font-weight", "text-anchor"],
  rect: ["fill", "fill-opacity"],
  tspan: ["fill"],
  path: ["fill"],
  line: ["stroke"],
};
/** Everything else, such as labels with exact dates, is only for the page. */
const KEPT_ATTRIBUTES: ReadonlySet<string> = new Set([
  ...["x", "y", "x1", "x2", "y1", "y2", "dy", "d", "rx"],
  ...["width", "height", "viewBox", "text-decoration"],
  ...Object.values(STYLES).flatMap((names) => names ?? []),
]);

/** An image that doesn't need anything from the page. */
export interface SvgFile {
  readonly text: string;
  readonly width: number;
  readonly height: number;
}

/** The logo itself, since a file can't load anything from the page. */
function drawnLogo(place: Readonly<Record<string, string | number>>): Element {
  const { documentElement } = new DOMParser().parseFromString(
    logo,
    "image/svg+xml",
  );
  for (const [name, value] of Object.entries(place)) {
    documentElement.setAttribute(name, String(value));
  }
  return document.importNode(documentElement, true);
}

/** Make `text` a link, which works when the file is opened by itself. */
function linkTo(text: Element): void {
  const link = create("a", { href: `https://${SITE}/`, target: "_blank" });
  text.replaceWith(link);
  link.append(text);
}

/** A copy of what `svg` looks like now, without anything that can't be seen. */
function standalone(svg: SVGSVGElement): SVGSVGElement {
  const copy = document.importNode(svg, true);
  const originals = [svg, ...svg.querySelectorAll("*")];
  for (const [i, element] of [copy, ...copy.querySelectorAll("*")].entries()) {
    const original = originals[i];
    if (!original) {
      continue;
    }
    if (element.classList.contains("target")) {
      element.remove();
      continue;
    }
    if (element instanceof SVGImageElement) {
      const { x, y, width, height } = element;
      element.replaceWith(
        drawnLogo({
          x: x.baseVal.value,
          y: y.baseVal.value,
          width: width.baseVal.value,
          height: height.baseVal.value,
        }),
      );
      continue;
    }
    const isLink = element.classList.contains("link");
    const computed = getComputedStyle(original);
    for (const name of STYLES[element.localName] ?? []) {
      element.setAttribute(name, computed.getPropertyValue(name));
    }
    for (const { name } of [...element.attributes]) {
      if (!KEPT_ATTRIBUTES.has(name)) {
        element.removeAttribute(name);
      }
    }
    if (isLink) {
      linkTo(element);
    }
  }
  return copy;
}

function serialize(svg: SVGSVGElement, width: number, height: number): SvgFile {
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(height));
  svg.setAttribute("font-family", FONT);
  return { text: new XMLSerializer().serializeToString(svg), width, height };
}

/** An `svg` with a `viewBox` that starts at 0, in its own size, not the page's. */
export function svgFile(svg: SVGSVGElement): SvgFile {
  const { width, height } = svg.viewBox.baseVal;
  return serialize(standalone(svg), width, height);
}

export interface ImageText {
  readonly title: string;
  /** Each on its own line, under the title. */
  readonly notes: readonly string[];
}

const MARGIN = 16;
const LINE = 18;
const LOGO = 40;

/** What one of the page's colors is now, since it depends on light or dark mode. */
function colorOf(name: string): string {
  const sample = document.createElement("span");
  sample.style.color = `var(--${name})`;
  document.body.append(sample);
  const { color } = getComputedStyle(sample);
  sample.remove();
  return color;
}

function textWidth(text: string, size: number, weight = 400): number {
  const context = canvasContext();
  context.font = `${weight} ${size}px ${FONT}`;
  return context.measureText(text).width;
}

/** Enough for the text around a small table. */
const MIN_WIDTH = 280;

/** One of the page's graphs, as it is now. */
export function graphFile(svg: SVGSVGElement, text: ImageText): SvgFile {
  return framed(standalone(svg), text);
}

/** Any other part of the page, as it is now. */
export function elementFile(element: Element, text: ImageText): SvgFile {
  return framed(drawElement(element), text);
}

/** `content`, with what the page says around it. */
function framed(content: SVGSVGElement, { title, notes }: ImageText): SvgFile {
  const inner = Math.max(MIN_WIDTH, content.width.baseVal.value);
  const width = inner + 2 * MARGIN;
  const dim = colorOf("text-dim");
  /** Text that's smaller if it wouldn't fit, such as on a phone. */
  const line = (
    text: string,
    y: number,
    { size = 12, weight = 400, fill = dim, room = inner } = {},
  ) =>
    create(
      "text",
      {
        x: MARGIN,
        y,
        "font-size": size * Math.min(1, room / textWidth(text, size, weight)),
        "font-weight": weight,
        fill,
      },
      text,
    );
  const beside = { room: inner - LOGO - 8 };

  const top = MARGIN + Math.max(LOGO, 24 + notes.length * LINE) + 8;
  const footer = top + content.height.baseVal.value + LINE;
  content.setAttribute("x", String(MARGIN));
  content.setAttribute("y", String(top));

  const site = create(
    "tspan",
    { fill: colorOf("link"), "text-decoration": "underline" },
    SITE,
  );
  const isNarrow = textWidth(`${SITE} ${AUTHOR}`, 12) > inner;
  const credit = line("", footer);
  credit.setAttribute("font-size", "12");
  credit.append(site, ...(isNarrow ? [] : [` ${AUTHOR}`]));
  linkTo(site);

  const height = footer + (isNarrow ? LINE : 0) + MARGIN;
  const image = create("svg", { viewBox: `0 0 ${width} ${height}` });
  image.append(
    create("rect", { width, height, fill: colorOf("surface") }),
    line(title, MARGIN + 16, {
      ...beside,
      size: 16,
      weight: 600,
      fill: colorOf("text"),
    }),
    ...notes.map((note, i) =>
      line(note, MARGIN + 18 + (i + 1) * LINE, i === 0 ? beside : {}),
    ),
    drawnLogo({
      x: width - MARGIN - LOGO,
      y: MARGIN,
      width: LOGO,
      height: LOGO,
    }),
    content,
    credit,
    ...(isNarrow ? [line(AUTHOR, footer + LINE)] : []),
  );
  return serialize(image, width, height);
}

export function svgBlob({ text }: SvgFile): Blob {
  return new Blob([text], { type: "image/svg+xml" });
}

export function canvasBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob);
      } else {
        reject(new Error("the browser couldn't make the image"));
      }
    }, "image/png");
  });
}

/** Wide enough to be sharp, even from a phone's narrow graph. */
const MIN_PNG_WIDTH = 1280;
/** Safari can't make bigger ones, which a long table could need. */
const MAX_PNG_PIXELS = 16_000_000;

export async function pngBlob({ text, width, height }: SvgFile): Promise<Blob> {
  const image = new Image();
  // The page's `Content-Security-Policy` allows `data:` images, but not `blob:` ones.
  image.src = `data:image/svg+xml,${encodeURIComponent(text)}`;
  await image.decode();
  const scale = Math.min(
    Math.max(2, MIN_PNG_WIDTH / width),
    Math.sqrt(MAX_PNG_PIXELS / (width * height)),
  );
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("the browser couldn't make the image");
  }
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvasBlob(canvas);
}

export function saveFile(contents: Blob, name: string): void {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(contents);
  link.download = name;
  link.click();
  // The browser needs it until the download starts.
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

/** Whether this browser can send an image to other apps, which is mostly on phones. */
export function canShare(): boolean {
  const file = new File([], "omny.png", { type: "image/png" });
  return navigator.canShare?.({ files: [file] }) ?? false;
}

export function shareFile(contents: Blob, name: string): Promise<void> {
  const file = new File([contents], name, { type: contents.type });
  return navigator.share({ files: [file] });
}

/** Something to try that can fail, and what went wrong the last time, or an empty string. */
export function useAttempt(): [
  string,
  (attempt: () => Promise<void> | void) => Promise<void>,
] {
  const [problem, setProblem] = useState("");
  return [
    problem,
    async (attempt) => {
      try {
        await attempt();
        setProblem("");
      } catch (error) {
        // Closing the list of apps isn't a problem.
        if (!(error instanceof DOMException && error.name === "AbortError")) {
          setProblem(
            `Couldn't do that: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
    },
  ];
}
