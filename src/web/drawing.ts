/** Draw a part of the page as an SVG, from where the browser put everything. */

export const NAMESPACE = "http://www.w3.org/2000/svg";
export const FONT = "system-ui, -apple-system, 'Segoe UI', sans-serif";

/** What doesn't mean anything in an image. */
const CONTROLS = "button, input, select, details, .fields, .hidden";

export function create<K extends keyof SVGElementTagNameMap>(
  name: K,
  attributes: Readonly<Record<string, string | number>>,
  text = "",
): SVGElementTagNameMap[K] {
  const element = document.createElementNS(NAMESPACE, name);
  for (const [name, value] of Object.entries(attributes)) {
    element.setAttribute(name, String(value));
  }
  element.textContent = text;
  return element;
}

export function canvasContext(): CanvasRenderingContext2D {
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) {
    throw new Error("the browser couldn't make the image");
  }
  return context;
}

interface Color {
  readonly rgb: string;
  /** From 0 to 1. */
  readonly opacity: number;
}

/** Browsers can give colors in ways that other programs can't read, such as `oklab()`. */
function colorReader(context: CanvasRenderingContext2D) {
  const known = new Map<string, Color>();
  return (color: string): Color => {
    const before = known.get(color);
    if (before) {
      return before;
    }
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = color;
    context.fillRect(0, 0, 1, 1);
    const [r = 0, g = 0, b = 0, alpha = 0] = context.getImageData(
      0,
      0,
      1,
      1,
    ).data;
    const read = { rgb: `rgb(${r}, ${g}, ${b})`, opacity: alpha / 255 };
    known.set(color, read);
    return read;
  };
}

interface Line {
  text: string;
  left: number;
  right: number;
  top: number;
}

/** The lines that the browser split a text into. */
function linesOf(node: Text): Line[] {
  const lines: Line[] = [];
  const range = document.createRange();
  for (const [i, character] of [...node.data].entries()) {
    // Everything on the page is in the characters that take one unit.
    range.setStart(node, i);
    range.setEnd(node, i + 1);
    const { left, right, top, width } = range.getBoundingClientRect();
    if (width === 0) {
      continue;
    }
    let line = lines.at(-1);
    const isSpace = /\s/.test(character);
    if (!line || Math.abs(line.top - top) > 2) {
      if (isSpace) {
        continue;
      }
      line = { text: "", left, right, top };
      lines.push(line);
    }
    line.text += isSpace ? " " : character;
    if (!isSpace) {
      line.right = right;
    }
  }
  return lines.map((line) => ({ ...line, text: line.text.trimEnd() }));
}

const rounded = (value: number) => Math.round(value * 100) / 100;

/** Text, backgrounds, and borders, which is all that the page's tables and calendars have. */
export function drawElement(root: Element): SVGSVGElement {
  const context = canvasContext();
  const readColor = colorReader(context);
  const origin = root.getBoundingClientRect();
  const width = Math.ceil(origin.width);
  const height = Math.ceil(origin.height);
  const drawing = create("svg", { width, height });

  function drawBox(element: Element, style: CSSStyleDeclaration): void {
    const box = element.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) {
      return;
    }
    const place = {
      x: rounded(box.left - origin.left),
      y: rounded(box.top - origin.top),
      width: rounded(box.width),
      height: rounded(box.height),
    };
    const background = readColor(style.backgroundColor);
    if (background.opacity > 0) {
      drawing.append(
        create("rect", {
          ...place,
          // A bar's square end is drawn over the rounded one.
          rx: Number.parseFloat(style.borderTopRightRadius) || 0,
          fill: background.rgb,
          "fill-opacity": rounded(background.opacity),
        }),
      );
      if (
        style.borderTopLeftRadius === "0px" &&
        style.borderTopRightRadius !== "0px"
      ) {
        drawing.append(
          create("rect", {
            ...place,
            width: rounded(box.width / 2),
            fill: background.rgb,
            "fill-opacity": rounded(background.opacity),
          }),
        );
      }
    }
    const border = Number.parseFloat(style.borderTopWidth);
    if (!(border > 0) || style.borderTopStyle === "none") {
      return;
    }
    const color = readColor(style.borderTopColor);
    const stroke = {
      stroke: color.rgb,
      "stroke-opacity": rounded(color.opacity),
      "stroke-width": border,
    };
    if (Number.parseFloat(style.borderBottomWidth) > 0) {
      drawing.append(
        create("rect", {
          x: place.x + border / 2,
          y: place.y + border / 2,
          width: place.width - border,
          height: place.height - border,
          rx: Number.parseFloat(style.borderTopRightRadius) || 0,
          fill: "none",
          ...stroke,
          ...(style.borderTopStyle === "dashed"
            ? { "stroke-dasharray": "3 2" }
            : {}),
        }),
      );
    } else {
      const y = place.y + border / 2;
      drawing.append(
        create("line", {
          x1: place.x,
          x2: place.x + place.width,
          y1: y,
          y2: y,
          ...stroke,
        }),
      );
    }
  }

  function drawText(node: Text, style: CSSStyleDeclaration): void {
    const size = Number.parseFloat(style.fontSize);
    context.font = `${style.fontWeight} ${size}px ${FONT}`;
    const { fontBoundingBoxAscent: ascent } = context.measureText("0");
    const isEnd = style.textAlign === "right";
    for (const line of linesOf(node)) {
      drawing.append(
        create(
          "text",
          {
            x: rounded((isEnd ? line.right : line.left) - origin.left),
            y: rounded(line.top - origin.top + ascent),
            "font-size": size,
            "font-weight": style.fontWeight,
            fill: readColor(style.color).rgb,
            // So numbers still line up in another font.
            ...(isEnd ? { "text-anchor": "end" } : {}),
          },
          line.text,
        ),
      );
    }
  }

  function draw(element: Element): void {
    const style = getComputedStyle(element);
    if (element.matches(CONTROLS) || style.display === "none") {
      return;
    }
    drawBox(element, style);
    for (const child of element.childNodes) {
      if (child instanceof Text) {
        drawText(child, style);
      } else if (child instanceof Element) {
        draw(child);
      }
    }
  }

  draw(root);
  return drawing;
}
