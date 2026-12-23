import type { BuildInfo } from "./build-info.ts";

/** `scripts/build.ts` fills this in. */
declare const __BUILD_INFO__: BuildInfo;

const REPO = "https://github.com/kkysen/omny-summary";

/** The version in the corner, which opens to show the commit it was built from. */
export function Version() {
  const { version, commit, commitDate, modified } = __BUILD_INFO__;
  // In the user's own locale and time zone.
  const date = new Date(commitDate).toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  });
  return (
    <details class="version">
      <summary>
        v{version}
        {modified && " (modified)"}
      </summary>
      <div>
        Commit{" "}
        <a href={`${REPO}/commit/${commit}`} target="_blank" rel="noreferrer">
          {commit.slice(0, 7)}
        </a>
      </div>
      <time dateTime={commitDate}>{date}</time>
    </details>
  );
}
