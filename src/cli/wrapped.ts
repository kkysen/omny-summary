import { newYorkTime, weekday } from "../core/time.ts";
import {
  type CalendarDay,
  defaultYear,
  wrap,
  type Wrapped,
} from "../core/wrapped.ts";
import {
  formatHour,
  formatPercent,
  MONTHS,
  WEEKDAYS,
} from "../display/format.ts";
import {
  missingText,
  STYLE_REASONS,
  styleText,
  styleWithArticle,
  wrappedFacts,
  wrappedTitle,
} from "../display/wrapped-text.ts";
import { CARD_OPTIONS, chooseCards, excludedText } from "./cards.ts";
import { type Command, parseArguments } from "./command.ts";
import { UsageError } from "./errors.ts";
import { readFiles } from "./files.ts";
import { findFiles, FOLDER_OPTION } from "./folder.ts";
import { Layout, type Output } from "./layout.ts";

function parseYear(text: string): number {
  if (!/^20\d\d$/.test(text)) {
    throw new UsageError(
      `invalid --year: ${JSON.stringify(text)}, expected a year like 2026`,
    );
  }
  return Number(text);
}

function parseDayStart(text: string): number {
  const hour = /^\d{1,2}$/.test(text) ? Number(text) : NaN;
  if (!(hour < 24)) {
    throw new UsageError(
      `invalid --day-start: ${JSON.stringify(text)}, expected an hour from 0 to 23`,
    );
  }
  return hour;
}

/** A row for each weekday, and a column for each week. */
function calendarRows(calendar: readonly CalendarDay[]) {
  const [first] = calendar;
  const before = first ? weekday(first.date) : 0;
  const weeks = Math.ceil((before + calendar.length) / 7);
  return {
    rows: WEEKDAYS.map((label, day) => ({
      label,
      values: Array.from(
        { length: weeks },
        (_, week) => calendar[week * 7 + day - before]?.rides ?? null,
      ),
    })),
    // Each month is above the week with its first day.
    labels: calendar.flatMap(({ date }, i) =>
      date.endsWith("-01")
        ? [
            {
              text: MONTHS[Number(date.slice(5, 7)) - 1] ?? "",
              at: Math.floor((before + i) / 7),
            },
          ]
        : [],
    ),
  };
}

function wrappedText(
  wrapped: Wrapped,
  excluded: readonly string[],
  output: Output,
): string {
  const without = excludedText(excluded);
  const layout = new Layout(output);
  const { summary, style, styleShares } = wrapped;
  const missing = missingText(wrapped);
  const [first, ...others] = wrappedFacts(wrapped).map(({ title, facts }) =>
    layout.section(
      title,
      layout.table(
        [{}, {}, {}],
        facts.map(({ name, value, detail }) => ({
          cells: [name, layout.style("bold", value), detail],
        })),
      ),
    ),
  );
  const { rows, labels } = calendarRows(wrapped.calendar);
  return [
    layout.section(
      wrappedTitle(wrapped),
      layout.note(`You're ${styleWithArticle(wrapped)}. ${styleText(wrapped)}`),
      missing === null ? [] : layout.note(missing),
      without === null ? [] : layout.note(without),
    ),
    first,
    // Every day of a year is too much without the shading.
    ...(layout.hasBars
      ? [
          layout.section(
            "Every day",
            layout.calendar(rows, labels),
            layout.note(
              "Darker days have more rides. A dot is a day without any, and a blank is one without data.",
            ),
          ),
        ]
      : []),
    layout.section(
      "Your hours",
      layout.heatmap(
        wrapped.hours.map((values, day) => ({
          label: WEEKDAYS[day] ?? "",
          values,
        })),
        formatHour,
      ),
    ),
    ...others,
    layout.section(
      "Your style",
      layout.table(
        [
          { header: "Style" },
          { header: "Your rides", align: "right" },
          { header: "Needs", align: "right" },
          { header: "That were" },
        ],
        styleShares.map(({ name, rides, needed }) => ({
          cells: [
            name === style ? layout.style("bold", name) : name,
            formatPercent(rides, summary.rides.length),
            `${needed}%`,
            STYLE_REASONS[name],
          ],
        })),
      ),
    ),
  ].join("\n");
}

export const wrappedCommand: Command = async (args, output) => {
  const { values, positionals } = parseArguments(args, {
    ...FOLDER_OPTION,
    ...CARD_OPTIONS,
    year: { type: "string" },
    "day-start": { type: "string", default: "0" },
  });
  const year = values.year === undefined ? null : parseYear(values.year);
  const dayStart = parseDayStart(values["day-start"]);
  const files = await readFiles(await findFiles(positionals, values.folder));
  const { exports, excluded } = await chooseCards(
    files.flatMap((file) => file.exports),
    values,
  );
  const now = newYorkTime(Date.now());
  const wrapped = wrap(
    exports,
    year ?? defaultYear(exports, now),
    now,
    dayStart,
  );
  return { text: wrappedText(wrapped, excluded, output) };
};
