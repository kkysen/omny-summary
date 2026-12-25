import type { ComponentChildren } from "preact";
import { useRef } from "preact/hooks";

import {
  elementFile,
  type ImageText,
  pngBlob,
  saveFile,
  svgBlob,
  type SvgFile,
  useAttempt,
} from "./image-file.ts";

/** Buttons to save something on the page as an image, which is made once one is pressed. */
export function SaveButtons({
  text,
  draw,
}: {
  readonly text: ImageText;
  readonly draw: () => SvgFile | null;
}) {
  const [problem, attempt] = useAttempt();
  const name = `omny-${text.title.toLowerCase().replaceAll(" ", "-")}`;
  const save = (type: "svg" | "png") =>
    attempt(async () => {
      const file = draw();
      if (file) {
        const blob = type === "svg" ? svgBlob(file) : await pngBlob(file);
        saveFile(blob, `${name}.${type}`);
      }
    });
  return (
    <>
      <span class="save">
        {(["svg", "png"] as const).map((type) => (
          <button
            key={type}
            type="button"
            aria-label={`Save ${text.title} as ${type.toUpperCase()}`}
            onClick={() => void save(type)}
          >
            Save {type.toUpperCase()}
          </button>
        ))}
      </span>
      {problem !== "" && (
        <span class="problem" role="alert">
          {problem}
        </span>
      )}
    </>
  );
}

/** Something that can be saved as it looks on the page, without the buttons in it. */
export function Savable({
  text,
  children,
}: {
  readonly text: ImageText;
  readonly children: ComponentChildren;
}) {
  const content = useRef<HTMLDivElement>(null);
  return (
    <div class="savable">
      <div ref={content}>{children}</div>
      <SaveButtons
        text={text}
        draw={() => {
          // A wide table scrolls, but all of it is saved.
          const element =
            content.current?.querySelector("table") ??
            content.current?.firstElementChild;
          return element ? elementFile(element, text) : null;
        }}
      />
    </div>
  );
}
