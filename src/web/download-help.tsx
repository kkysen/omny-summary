import { useState } from "preact/hooks";

import {
  downloadUrl,
  type HistoryPart,
  historyParts,
  type MissingPart,
  OMNY,
} from "../core/download.ts";
import type { Export } from "../core/export.ts";
import { addDays, dateOf, newYorkTime } from "../core/time.ts";
import { formatCount, formatDate, formatPercent } from "../display/format.ts";
import { Table } from "./table.tsx";

function partDates(part: HistoryPart): readonly [string, string] {
  const [first, last] =
    part.kind === "arrived"
      ? [dateOf(part.period.start), dateOf(part.period.end)]
      : [part.piece.from, addDays(part.piece.until, -1)];
  return [formatDate(first), formatDate(last)];
}

/** On one line or two, but never with a date split in the middle. */
function Dates({ part }: { readonly part: HistoryPart }) {
  const [first, last] = partDates(part);
  return (
    <>
      <span class="unbroken">{first} to</span>{" "}
      <span class="unbroken">{last}</span>
    </>
  );
}

interface DownloadHelpProps {
  readonly exports: readonly Export[];
  readonly hasBadFiles: boolean;
}

/**
 * Links to download each part of the user's history that isn't in their files yet.
 * The page can't see the downloads themselves, only the files that are added.
 */
export function DownloadHelp({ exports, hasBadFiles }: DownloadHelpProps) {
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const history = historyParts(exports, newYorkTime(Date.now()));
  const { parts, missing, coveredDays, totalDays } = history;
  const hasEmpty = parts.some(
    (part) => part.kind === "arrived" && part.trips === 0,
  );

  const overlaps =
    parts.some(({ kind }) => kind === "arrived") &&
    parts.some((part) => part.kind === "missing" && !part.piece.fillsGap);

  function status(part: HistoryPart) {
    if (part.kind === "arrived") {
      return part.trips === 0 ? (
        "Added, with no trips"
      ) : (
        <span class="good">
          Added, with {formatCount(part.trips)}{" "}
          {part.trips === 1 ? "trip" : "trips"}
        </span>
      );
    }
    return (
      <>
        {link(part)}
        {opened.has(downloadUrl(part.piece)) && (
          <span class="waiting">Waiting for you to add its file</span>
        )}
      </>
    );
  }

  function link(part: MissingPart) {
    const url = downloadUrl(part.piece);
    return (
      <a
        class="button"
        href={url}
        target="_blank"
        rel="noreferrer"
        aria-label={`Download ${partDates(part).join(" to ")}`}
        onClick={() => setOpened(new Set([...opened, url]))}
      >
        {opened.has(url) ? "Try again" : "Download"}
      </a>
    );
  }

  return (
    <section>
      <h2>Download your history</h2>
      <p>
        {missing === 0 ? (
          <strong>Your files have your whole history.</strong>
        ) : (
          <>
            <strong>
              {formatCount(missing)} {missing === 1 ? "download" : "downloads"}{" "}
              left.
            </strong>{" "}
            OMNY only gives you about a year at a time.
          </>
        )}
      </p>
      <div class="progress">
        <progress
          aria-label="How much of the time since OMNY started your files cover"
          max={totalDays}
          value={coveredDays}
        />
        <span>{formatPercent(coveredDays, totalDays)}</span>
      </div>
      {/* It has to stay open while they're adding the downloads. */}
      <details open={exports.length === 0 || opened.size > 0}>
        <summary>
          {missing === 0
            ? "What's in them"
            : exports.length === 0
              ? "Get your files"
              : "Get the rest"}
        </summary>
        {missing > 0 && (
          <ol>
            <li>
              <a href={`${OMNY}/signin`} target="_blank" rel="noreferrer">
                Sign in to OMNY
              </a>{" "}
              in this browser.
            </li>
            <li>Open each download below, starting with the newest.</li>
            <li>
              Add the files to this page. It can't see your downloads, so this
              list only changes once you do.
            </li>
          </ol>
        )}
        <Table
          label="Your history"
          columns={[{ header: "Dates" }, { header: "Status" }]}
          rows={parts.map((part) => ({
            cells: [<Dates part={part} />, status(part)],
          }))}
        />
        {overlaps && (
          <p class="note">
            The newest download starts a week before your files end, in case
            OMNY added trips late. Trips in both are only counted once.
          </p>
        )}
        {hasEmpty && missing > 0 && (
          <p class="note">
            If a year has no trips because you weren't using OMNY yet, you can
            skip the ones before it.
          </p>
        )}
      </details>
      {missing > 0 && (opened.size > 0 || hasBadFiles) && (
        <details>
          <summary>If a download doesn't work</summary>
          <ul>
            <li>
              <strong>OMNY's sign-in page opens:</strong> you're signed out,
              which seems to happen after about an hour. Sign in, and then try
              the download again from here.
            </li>
            <li>
              <strong>There's an error page:</strong> OMNY's site fails now and
              then. Wait a minute, and try again.
            </li>
            <li>
              <strong>Nothing happens:</strong> a full year can take OMNY most
              of a minute, so give it some time.
            </li>
            <li>
              <strong>This page says it's a web page, not an export:</strong>{" "}
              that's one of the errors above, saved as a file. Try the download
              again.
            </li>
          </ul>
        </details>
      )}
    </section>
  );
}
