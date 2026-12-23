import { allCards, type CardTrips, withoutCards } from "../core/cards.ts";
import type { Export } from "../core/export.ts";
import { cardName, formatCount } from "../display/format.ts";
import { type Command, parseArguments } from "./command.ts";
import { InputError, UsageError } from "./errors.ts";
import { readFiles } from "./files.ts";
import { findFiles, FOLDER_OPTION } from "./folder.ts";
import { Layout } from "./layout.ts";
import { readSettings, saveSettings } from "./settings.ts";

/** For commands that can leave out some cards. */
export const CARD_OPTIONS: {
  "exclude-card": { type: "string"; multiple: true; default: string[] };
  "all-cards": { type: "boolean"; default: false };
} = {
  "exclude-card": { type: "string", multiple: true, default: [] },
  "all-cards": { type: "boolean", default: false },
};

/** Find a card by the end of its number, which is all that's shown of it. */
function findCard(
  option: string,
  ending: string,
  cards: readonly string[],
): string {
  const found = cards.filter((card) => ending !== "" && card.endsWith(ending));
  const [card, ...others] = found;
  if (card === undefined) {
    throw new UsageError(
      `invalid ${option}: ${JSON.stringify(ending)}, no card's number ends in that`,
    );
  }
  if (others.length > 0) {
    throw new UsageError(
      `invalid ${option}: ${JSON.stringify(ending)}, ${found.length} cards end in that, so use more of its number`,
    );
  }
  return card;
}

export interface ChosenCards {
  readonly exports: readonly Export[];
  /** The cards in the exports that were left out. */
  readonly excluded: readonly string[];
}

/** The exports without the cards that are always left out, and the ones left out this time. */
export async function chooseCards(
  exports: readonly Export[],
  options: {
    readonly "exclude-card": readonly string[];
    readonly "all-cards": boolean;
  },
): Promise<ChosenCards> {
  const cards = allCards(exports).map(({ card }) => card);
  const saved = options["all-cards"]
    ? []
    : (await readSettings()).excludedCards;
  const chosen = new Set([
    ...saved,
    ...options["exclude-card"].map((ending) =>
      findCard("--exclude-card", ending, cards),
    ),
  ]);
  const excluded = cards.filter((card) => chosen.has(card));
  if (cards.length > 0 && excluded.length === cards.length) {
    throw new InputError(
      "every card is left out, so use --all-cards, or `omny cards --include`",
    );
  }
  return { exports: withoutCards(exports, chosen), excluded };
}

/** Which cards were left out, or `null` if none were. */
export function excludedText(excluded: readonly string[]): string | null {
  return excluded.length === 0
    ? null
    : `This leaves out the ${excluded.length === 1 ? "card" : "cards"} ending in ${excluded.map((card) => card.slice(-4)).join(", ")}.`;
}

/** Show the cards, or change which ones are left out from now on. */
export const cardsCommand: Command = async (args, output) => {
  const { values, positionals } = parseArguments(args, {
    ...FOLDER_OPTION,
    exclude: { type: "string", multiple: true, default: [] },
    include: { type: "string", multiple: true, default: [] },
  });
  const files = await readFiles(await findFiles(positionals, values.folder));
  const cards = allCards(files.flatMap((file) => file.exports));
  const numbers = cards.map(({ card }) => card);

  const settings = await readSettings();
  const excluded = new Set(settings.excludedCards);
  // Find all of them first, so a mistake in one doesn't change the others.
  const toExclude = values.exclude.map((ending) =>
    findCard("--exclude", ending, numbers),
  );
  const toInclude = values.include.map((ending) =>
    // It may not be in these files.
    findCard("--include", ending, [...new Set([...numbers, ...excluded])]),
  );
  if (toExclude.some((card) => toInclude.includes(card))) {
    throw new UsageError("the same card can't be both excluded and included");
  }
  for (const card of toExclude) {
    excluded.add(card);
  }
  for (const card of toInclude) {
    excluded.delete(card);
  }
  if (toExclude.length > 0 || toInclude.length > 0) {
    await saveSettings({ ...settings, excludedCards: [...excluded] });
  }

  const layout = new Layout(output);
  const row = ({ card, trips }: CardTrips) => ({
    cells: [
      cardName(card),
      formatCount(trips),
      excluded.has(card) ? "left out" : "",
    ],
  });
  return {
    text: layout.section(
      "Cards",
      layout.table(
        [{ header: "" }, { header: "Trips", align: "right" }, {}],
        cards.map(row),
      ),
      layout.note(
        "Leave one out from now on with `omny cards --exclude 1234`, and undo it with `--include 1234`, using the end of its number.",
      ),
    ),
  };
};
