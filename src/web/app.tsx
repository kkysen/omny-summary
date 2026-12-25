import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "preact/hooks";

import { allCards, withoutCards } from "../core/cards.ts";
import { coveredPeriods } from "../core/combine.ts";
import { NoTripsError, summarize, type Summary } from "../core/summary.ts";
import type { Export } from "../core/export.ts";
import { ALL_DATES, dateOf, type DateRange } from "../core/time.ts";
import { cardName, formatCount, formatDate } from "../display/format.ts";
import { useAddress } from "./address-bar.ts";
import {
  type DroppedFile,
  droppedFiles,
  filesInPickedFolder,
  pickedFiles,
} from "./dropped.ts";
import { DateRangeChoice } from "./date-range.tsx";
import { DownloadHelp } from "./download-help.tsx";
import { exampleFiles } from "./example.ts";
import {
  addFiles,
  checkFiles,
  filePeriod,
  type LoadedFile,
  loadFile,
} from "./files.ts";
import { forget, remember, remembered } from "./storage.ts";
import { formatAddress, type Page } from "./address.ts";
import icon from "./icon.svg";
import { SummaryView } from "./summary-view.tsx";
import { Table } from "./table.tsx";
import { Update } from "./update.tsx";
import { WrappedView } from "./wrapped-view.tsx";

interface Files {
  readonly files: readonly LoadedFile[];
  /** Made-up files are never mixed with the user's, or remembered. */
  readonly isExample: boolean;
}

const NO_FILES: Files = { files: [], isExample: false };

function filesText(count: number): string {
  return `${formatCount(count)} ${count === 1 ? "file" : "files"}`;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function useFiles() {
  const [shown, setShown] = useState(NO_FILES);
  const [excludedCards, setExcludedCards] = useState<ReadonlySet<string>>(
    new Set(),
  );
  /** `null` until it's known, so that new files never replace the remembered ones before they're read. */
  const [isRemembering, setRemembering] = useState<boolean | null>(null);
  const [status, setStatus] = useState("");
  const [storageProblem, setStorageProblem] = useState("");
  // Files are read in the background, so state from when that started can be out of date.
  const current = useRef({ shown, excludedCards, isRemembering });
  const saves = useRef(Promise.resolve());

  /** Run after any earlier one, so the last change always wins. */
  function store(what: string, action: () => Promise<void>): Promise<void> {
    saves.current = saves.current.then(async () => {
      try {
        await action();
        setStorageProblem("");
      } catch (error) {
        setStorageProblem(`Couldn't ${what}: ${messageOf(error)}`);
      }
    });
    return saves.current;
  }

  function save(): Promise<void> {
    const { shown, excludedCards } = current.current;
    return store("remember your files", () =>
      remember({ files: shown.files, excludedCards: [...excludedCards] }),
    );
  }

  function show(next: Files): void {
    current.current.shown = next;
    setShown(next);
    if (current.current.isRemembering && !next.isExample) {
      void save();
    }
  }

  function excludeCards(cards: ReadonlySet<string>): void {
    current.current.excludedCards = cards;
    setExcludedCards(cards);
    const { shown, isRemembering } = current.current;
    if (isRemembering && !shown.isExample) {
      void save();
    }
  }

  function changeRemembering(value: boolean): void {
    current.current.isRemembering = value;
    setRemembering(value);
    void (value ? save() : store("delete the remembered files", forget));
  }

  async function add(dropped: readonly DroppedFile[]): Promise<void> {
    if (dropped.length === 0) {
      setStatus("There are no zips or .csvs in there.");
      return;
    }
    setStatus(`Reading ${filesText(dropped.length)}…`);
    const loaded = await Promise.all(
      dropped.map(({ name, read }) => loadFile(name, read)),
    );
    const { files, isExample } = current.current.shown;
    const before = isExample ? [] : files;
    const after = addFiles(before, loaded);
    show({ files: after, isExample: false });
    const added = loaded.filter((file) => after.includes(file)).length;
    const copies = loaded.length - added;
    setStatus(
      [
        `Added ${filesText(added)}.`,
        ...(copies > 0
          ? [`Skipped ${filesText(copies)} that you already added.`]
          : []),
      ].join(" "),
    );
  }

  async function showExample(): Promise<void> {
    const files = await Promise.all(
      exampleFiles().map(({ name, text }) =>
        loadFile(name, () => Promise.resolve(new TextEncoder().encode(text))),
      ),
    );
    show({ files, isExample: true });
    setStatus("Showing made-up data.");
  }

  function remove(file: LoadedFile): void {
    const { files, isExample } = current.current.shown;
    const left = files.filter(({ id }) => id !== file.id);
    show({ files: left, isExample: isExample && left.length > 0 });
    setStatus(`Removed ${file.name}.`);
  }

  function clear(): void {
    show(NO_FILES);
    setStatus("Removed every file.");
  }

  useEffect(() => {
    void (async () => {
      let saved;
      try {
        saved = await remembered();
      } catch {
        // Some browsers don't allow storage in private windows.
        saved = "off" as const;
      }
      if (saved === "off") {
        current.current.isRemembering = false;
        setRemembering(false);
        return;
      }
      const loaded = await Promise.all(
        saved.files.map(({ name, bytes }) =>
          loadFile(name, () => Promise.resolve(bytes)),
        ),
      );
      // Files may have been dropped in already.
      const { files, isExample } = current.current.shown;
      // This is before remembering is on, so it isn't saved without the files.
      excludeCards(
        new Set([...saved.excludedCards, ...current.current.excludedCards]),
      );
      current.current.isRemembering = true;
      setRemembering(true);
      if (!isExample || loaded.length > 0) {
        show({
          files: addFiles(loaded, isExample ? [] : files),
          isExample: false,
        });
      }
    })();
  }, []);

  return {
    ...shown,
    excludedCards,
    excludeCards,
    isRemembering,
    status,
    storageProblem,
    add,
    remove,
    clear,
    remember: changeRemembering,
    showExample,
  };
}

/** Let files be dropped anywhere, since missing a small target would open the file instead. */
function useDrop(onDrop: (files: Promise<DroppedFile[]>) => void): boolean {
  const [isOver, setOver] = useState(false);
  const latest = useRef(onDrop);
  latest.current = onDrop;
  // Before the page is shown, so a file dropped right away is never opened instead.
  useLayoutEffect(() => {
    const hasFiles = (event: DragEvent) =>
      event.dataTransfer?.types.includes("Files") ?? false;
    const over = (event: DragEvent) => {
      if (hasFiles(event)) {
        event.preventDefault();
        setOver(true);
      }
    };
    const leave = (event: DragEvent) => {
      // It's only `null` when leaving the page, not when moving between its elements.
      if (event.relatedTarget === null) {
        setOver(false);
      }
    };
    const drop = (event: DragEvent) => {
      setOver(false);
      if (event.dataTransfer && hasFiles(event)) {
        event.preventDefault();
        latest.current(droppedFiles(event.dataTransfer));
      }
    };
    document.addEventListener("dragover", over);
    document.addEventListener("dragleave", leave);
    document.addEventListener("drop", drop);
    return () => {
      document.removeEventListener("dragover", over);
      document.removeEventListener("dragleave", leave);
      document.removeEventListener("drop", drop);
    };
  }, []);
  return isOver;
}

function Picker({
  name,
  isFolder,
  onPick,
}: {
  readonly name: string;
  readonly isFolder: boolean;
  readonly onPick: (files: readonly DroppedFile[]) => void;
}) {
  return (
    <label class="button">
      <input
        type="file"
        class="hidden"
        multiple
        {...(isFolder ? { webkitdirectory: true } : { accept: ".zip,.csv" })}
        onChange={({ currentTarget }) => {
          const files = currentTarget.files ?? [];
          onPick(isFolder ? filesInPickedFolder(files) : pickedFiles(files));
          // Otherwise, picking the same file again wouldn't do anything.
          currentTarget.value = "";
        }}
      />
      {name}
    </label>
  );
}

function fileDates(file: LoadedFile): string {
  const period = filePeriod(file);
  return period
    ? `${formatDate(dateOf(period.start))} to ${formatDate(dateOf(period.end))}`
    : "";
}

function FileList({
  files,
  onRemove,
}: {
  readonly files: readonly LoadedFile[];
  readonly onRemove: (file: LoadedFile) => void;
}) {
  return (
    <Table
      label="Files"
      columns={[
        { header: "File" },
        { header: "Trips", align: "right" },
        { header: "Dates" },
        {},
      ]}
      rows={files.map((file) => ({
        cells: [
          <span class="file">
            {file.name}
            {file.problem !== null && (
              <span class="problem"> {file.problem}</span>
            )}
          </span>,
          file.problem === null
            ? formatCount(
                file.exports.reduce((sum, { trips }) => sum + trips.length, 0),
              )
            : "",
          file.problem === null ? fileDates(file) : "",
          <button
            type="button"
            class="remove"
            aria-label={`Remove ${file.name}`}
            onClick={() => onRemove(file)}
          >
            Remove
          </button>,
        ],
      }))}
    />
  );
}

/** Choose which cards to count. Only if there's more than one. */
function CardChoices({
  exports,
  excluded,
  onChange,
}: {
  readonly exports: readonly Export[];
  readonly excluded: ReadonlySet<string>;
  readonly onChange: (excluded: ReadonlySet<string>) => void;
}) {
  const cards = useMemo(() => allCards(exports), [exports]);
  if (cards.length < 2) {
    return null;
  }
  return (
    <fieldset class="cards">
      <legend>Cards to count</legend>
      <p class="note">
        Uncheck any that you don't use yourself, such as your family's.
      </p>
      <div class="checks">
        {cards.map(({ card, trips }) => (
          <label key={card}>
            <input
              type="checkbox"
              checked={!excluded.has(card)}
              onChange={({ currentTarget: { checked } }) => {
                const others = [...excluded].filter((other) => other !== card);
                onChange(new Set(checked ? others : [...others, card]));
              }}
            />{" "}
            {cardName(card)}{" "}
            <span class="note">
              {formatCount(trips)} {trips === 1 ? "trip" : "trips"}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** `null` if there are no trips in the range. */
function summarizeRange(
  exports: readonly Export[],
  range: DateRange,
): Summary | null {
  try {
    return summarize(exports, range);
  } catch (error) {
    if (error instanceof NoTripsError) {
      return null;
    }
    throw error;
  }
}

/** The first and last date in the files. */
function datesIn(exports: readonly Export[]): DateRange {
  const periods = coveredPeriods(exports);
  const [first] = periods;
  const last = periods.at(-1);
  return first && last
    ? { from: dateOf(first.start), to: dateOf(last.end) }
    : ALL_DATES;
}

const PAGES: readonly { readonly page: Page; readonly name: string }[] = [
  { page: "summary", name: "Summary" },
  { page: "wrapped", name: "Wrapped" },
];

export function App() {
  const state = useFiles();
  const [address, changeAddress] = useAddress();
  const { isExample, isRemembering } = state;
  const isOver = useDrop((files) => void files.then(state.add));
  const { files, exports } = useMemo(
    () => checkFiles(state.files),
    [state.files],
  );
  const { excludedCards } = state;
  const counted = useMemo(
    () => withoutCards(exports, excludedCards),
    [exports, excludedCards],
  );
  const hasTrips = counted.some(({ trips }) => trips.length > 0);
  const { from, to } = address.range;
  const summary = useMemo(
    () => summarizeRange(counted, { from, to }),
    [counted, from, to],
  );
  const limits = useMemo(() => datesIn(counted), [counted]);
  const add = (dropped: readonly DroppedFile[]) => void state.add(dropped);

  return (
    <main>
      <header>
        <h1>
          <img src={icon} alt="" />
          OMNY Summary
        </h1>
        <p>
          See your rides, what you've paid, and what the weekly cap has saved
          you, from the trip history that you can download from{" "}
          <a href="https://omny.info/" target="_blank" rel="noreferrer">
            omny.info
          </a>
          .
        </p>
        <nav aria-label="Pages">
          {PAGES.map(({ page, name }) => (
            <a
              key={page}
              // A page of its own to go back from, unlike the other choices.
              href={`#${formatAddress({ ...address, page })}`}
              aria-current={address.page === page ? "page" : undefined}
            >
              {name}
            </a>
          ))}
        </nav>
      </header>

      <section class={isOver ? "drop over" : "drop"}>
        <h2>Your files</h2>
        <p>
          Drop in your OMNY zips, <code>.csv</code>s, or folders of them. They
          can overlap.
        </p>
        <div class="buttons">
          <Picker name="Choose files" isFolder={false} onPick={add} />
          <Picker name="Choose a folder" isFolder={true} onPick={add} />
          {files.length === 0 && (
            <button type="button" onClick={() => void state.showExample()}>
              Try it with made-up data
            </button>
          )}
          {files.length > 0 && (
            <button type="button" onClick={state.clear}>
              {isExample ? "Clear the made-up data" : "Remove all"}
            </button>
          )}
        </div>
        <p class="private">
          <strong>Your files never leave your browser.</strong> This page reads
          them on your device, and doesn't send them anywhere. It only saves
          them in this browser, so you don't have to add them again.
        </p>
        {isExample && (
          <p class="example">
            This is made-up data. Adding your own files replaces it.
          </p>
        )}
        {files.length > 0 && <FileList files={files} onRemove={state.remove} />}
        <p class="note" role="status">
          {state.status}
        </p>
        <CardChoices
          exports={exports}
          excluded={excludedCards}
          onChange={state.excludeCards}
        />
        {!isExample && (
          <div class="remember">
            <label>
              <input
                type="checkbox"
                checked={isRemembering ?? true}
                disabled={isRemembering === null}
                onChange={({ currentTarget }) =>
                  state.remember(currentTarget.checked)
                }
              />{" "}
              Remember your files in this browser
            </label>
            <span class="note">
              {isRemembering === false
                ? "You'd have to add them again each time."
                : "Uncheck this on a shared computer. It deletes the saved copy."}
            </span>
          </div>
        )}
        {state.storageProblem !== "" && (
          <p class="problem" role="alert">
            {state.storageProblem}
          </p>
        )}
      </section>

      {!isExample && (address.page === "summary" || !hasTrips) && (
        <DownloadHelp
          exports={exports}
          hasBadFiles={files.some(({ problem }) => problem !== null)}
        />
      )}

      {hasTrips && address.page === "summary" && (
        <DateRangeChoice
          range={address.range}
          limits={limits}
          onChange={changeAddress}
        />
      )}
      {hasTrips && !summary && address.page === "summary" && (
        <p>
          {from !== null && to !== null && from > to
            ? "The first date is after the last one, so there's nothing to show."
            : "You have no trips in these dates."}
        </p>
      )}
      {summary && address.page === "summary" && (
        <SummaryView
          summary={summary}
          address={address}
          onChange={changeAddress}
        />
      )}
      {hasTrips && address.page === "wrapped" && (
        <WrappedView
          exports={counted}
          address={address}
          onChange={changeAddress}
        />
      )}
      {!hasTrips && files.some(({ problem }) => problem === null) && (
        <p>
          {exports.some(({ trips }) => trips.length > 0)
            ? "Every card is unchecked, so there's nothing to show."
            : "There are no trips in these files."}
        </p>
      )}

      <footer>
        <p>
          Made by{" "}
          <a href="https://github.com/kkysen" target="_blank" rel="noreferrer">
            Khyber Sen
          </a>
          .{" "}
          <a
            href="https://github.com/kkysen/omny-summary"
            target="_blank"
            rel="noreferrer"
          >
            See the code on GitHub
          </a>
          .
        </p>
      </footer>
      <Update
        losesFiles={
          !isExample &&
          files.length > 0 &&
          (!isRemembering || state.storageProblem !== "")
        }
      />
    </main>
  );
}
