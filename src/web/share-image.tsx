import { useLayoutEffect, useRef, useState } from "preact/hooks";

import type { Wrapped } from "../core/wrapped.ts";
import { formatCount, MONTHS } from "../display/format.ts";
import {
  type ShareChoices,
  shareFacts,
  wrappedTitle,
} from "../display/wrapped-text.ts";

/** The shape that most apps show without cropping. */
const WIDTH = 1080;
const HEIGHT = 1350;
const MARGIN = 80;
const FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif';
/** The same in light and dark mode, since the image is seen somewhere else. */
const COLORS = {
  top: "#0b2a55",
  bottom: "#0f5bb5",
  text: "#ffffff",
  dim: "#c4dcfa",
  bar: "#8cc2ff",
};

interface TextStyle {
  readonly size: number;
  readonly weight?: number;
  readonly color?: string;
  readonly maxWidth?: number;
}

/** Write text no wider than `maxWidth`, by making it smaller if it has to be. */
function write(
  context: CanvasRenderingContext2D,
  text: string,
  [x, y]: readonly [number, number],
  style: TextStyle,
): void {
  const { size, weight = 400, color = COLORS.text } = style;
  const { maxWidth = WIDTH - 2 * MARGIN } = style;
  const setSize = (size: number) => {
    context.font = `${weight} ${size}px ${FONT}`;
  };
  setSize(size);
  const { width } = context.measureText(text);
  if (width > maxWidth) {
    setSize((size * maxWidth) / width);
  }
  context.fillStyle = color;
  context.fillText(text, x, y);
}

function draw(
  canvas: HTMLCanvasElement,
  wrapped: Wrapped,
  choices: ShareChoices,
): void {
  const context = canvas.getContext("2d");
  if (!context) {
    return;
  }
  const background = context.createLinearGradient(0, 0, 0, HEIGHT);
  background.addColorStop(0, COLORS.top);
  background.addColorStop(1, COLORS.bottom);
  context.fillStyle = background;
  context.fillRect(0, 0, WIDTH, HEIGHT);

  const dim = { size: 40, color: COLORS.dim };
  write(context, `${wrappedTitle(wrapped)} on OMNY`, [MARGIN, 130], dim);
  const rides = formatCount(wrapped.summary.rides.length);
  write(context, rides, [MARGIN, 320], { size: 210, weight: 700 });
  write(context, "subway and bus rides", [MARGIN, 385], { size: 46 });
  write(context, wrapped.style, [MARGIN, 520], { size: 84, weight: 700 });

  const facts = shareFacts(wrapped, choices);
  const columnWidth = (WIDTH - 2 * MARGIN) / 2;
  for (const [i, { name, value }] of facts.entries()) {
    const x = MARGIN + (i % 2) * columnWidth;
    const y = 640 + Math.floor(i / 2) * 120;
    const maxWidth = columnWidth - 30;
    write(context, value, [x, y], { size: 54, weight: 700, maxWidth });
    write(context, name, [x, y + 42], { ...dim, size: 32, maxWidth });
  }

  // The rides in each month, in the room that's left.
  const baseline = HEIGHT - 110;
  const top = 640 + Math.ceil(facts.length / 2) * 120;
  const slot = (WIDTH - 2 * MARGIN) / 12;
  const max = Math.max(1, ...wrapped.monthRides);
  context.textAlign = "center";
  for (const [month, count] of wrapped.monthRides.entries()) {
    const x = MARGIN + month * slot;
    const height = (count / max) * (baseline - top);
    context.fillStyle = COLORS.bar;
    context.fillRect(x + 6, baseline - height, slot - 12, height);
    write(context, MONTHS[month] ?? "", [x + slot / 2, baseline + 44], {
      ...dim,
      size: 28,
    });
  }
  context.textAlign = "start";
}

function toBlob(canvas: HTMLCanvasElement): Promise<Blob> {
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

/** Whether this browser can send an image to other apps, which is mostly on phones. */
function canShare(): boolean {
  const file = new File([], "omny.png", { type: "image/png" });
  return navigator.canShare?.({ files: [file] }) ?? false;
}

/** An image with the highlights. It's made in the browser, and only goes where the user sends it. */
export function ShareImage({ wrapped }: { readonly wrapped: Wrapped }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [choices, setChoices] = useState<ShareChoices>({
    money: false,
    times: false,
  });
  const [problem, setProblem] = useState("");
  const name = `omny-${wrapped.year}.png`;

  useLayoutEffect(() => {
    if (canvas.current) {
      draw(canvas.current, wrapped, choices);
    }
  }, [wrapped, choices]);

  async function withImage(use: (image: Blob) => Promise<void> | void) {
    if (!canvas.current) {
      return;
    }
    try {
      await use(await toBlob(canvas.current));
      setProblem("");
    } catch (error) {
      // Closing the list of apps isn't a problem.
      if (!(error instanceof DOMException && error.name === "AbortError")) {
        setProblem(
          `Couldn't do that: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }

  const save = (image: Blob) => {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(image);
    link.download = name;
    link.click();
    // The browser needs it until the download starts.
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  };
  const share = (image: Blob) =>
    navigator.share({ files: [new File([image], name, { type: image.type })] });

  const alt = [
    `${wrappedTitle(wrapped)}: ${formatCount(wrapped.summary.rides.length)} rides`,
    wrapped.style,
    ...shareFacts(wrapped, choices).map(
      ({ name, value }) => `${value} ${name}`,
    ),
  ].join(", ");

  return (
    <section>
      <h2>Share it</h2>
      <div class="share">
        <canvas
          ref={canvas}
          width={WIDTH}
          height={HEIGHT}
          role="img"
          aria-label={alt}
        />
        <div>
          <p>
            The image is made in your browser. What you paid, and exact dates
            and times, are only on it if you add them.
          </p>
          <div class="checks">
            <label>
              <input
                type="checkbox"
                checked={choices.money}
                onChange={({ currentTarget: { checked } }) =>
                  setChoices((choices) => ({ ...choices, money: checked }))
                }
              />{" "}
              Show money
            </label>
            <label>
              <input
                type="checkbox"
                checked={choices.times}
                onChange={({ currentTarget: { checked } }) =>
                  setChoices((choices) => ({ ...choices, times: checked }))
                }
              />{" "}
              Show exact dates and times
            </label>
          </div>
          <div class="buttons">
            <button type="button" onClick={() => void withImage(save)}>
              Save the image
            </button>
            {canShare() && (
              <button type="button" onClick={() => void withImage(share)}>
                Share it
              </button>
            )}
          </div>
          {problem !== "" && (
            <p class="problem" role="alert">
              {problem}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
