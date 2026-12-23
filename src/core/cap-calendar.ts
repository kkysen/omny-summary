import type { Summary } from "./summary.ts";
import { addDays, dateOf, daysBetween, type LocalDate } from "./time.ts";
import { type CapWeek, capWeeks } from "./weekly-cap.ts";

/** Both days are included. */
export interface DateSpan {
  readonly start: LocalDate;
  readonly end: LocalDate;
}

const WEEK = 7;

function earliest(a: LocalDate, b: LocalDate): LocalDate {
  return a < b ? a : b;
}

function latest(a: LocalDate, b: LocalDate): LocalDate {
  return a > b ? a : b;
}

/** Every date in `span`, in order. */
export function datesIn({ start, end }: DateSpan): LocalDate[] {
  return Array.from({ length: daysBetween(start, end) + 1 }, (_, i) =>
    addDays(start, i),
  );
}

/**
 * The days of one card's weeks, oldest first, without any overlap.
 * A week ends early if OMNY started the next one before it was over.
 */
function cardSpans(weeks: readonly CapWeek[]): DateSpan[] {
  const spans: DateSpan[] = [];
  for (const [i, week] of weeks.entries()) {
    const next = weeks[i + 1];
    const last = spans.at(-1);
    // For weeks from Monday, this is the Monday, even if the first ride is later.
    const start = addDays(week.end, 1 - WEEK);
    const span = {
      start: last ? latest(start, addDays(last.end, 1)) : start,
      end: next
        ? earliest(week.end, addDays(dateOf(next.first), -1))
        : week.end,
    };
    if (span.start <= span.end) {
      spans.push(span);
    }
  }
  return spans;
}

/** The weeks of every card, but where they overlap, only the one with the most taps. */
function chosenWeeks(summary: Summary): DateSpan[] {
  const { allRides, allPeriods, trips } = summary;
  const weeks = capWeeks(allRides, allPeriods, summary);
  const tripsByCard = Map.groupBy(trips, ({ card }) => card);
  const candidates = [...Map.groupBy(weeks, ({ card }) => card)]
    .flatMap(([card, weeks]) => {
      const dates = (tripsByCard.get(card) ?? []).map(({ time }) =>
        dateOf(time),
      );
      return cardSpans(weeks).map((span) => ({
        ...span,
        taps: dates.filter((date) => date >= span.start && date <= span.end)
          .length,
      }));
    })
    .sort((a, b) => b.taps - a.taps);
  const chosen: DateSpan[] = [];
  for (const { start, end } of candidates) {
    if (chosen.every((other) => end < other.start || start > other.end)) {
      chosen.push({ start, end });
    }
  }
  return chosen.sort((a, b) => (a.start < b.start ? -1 : 1));
}

/**
 * Split the dates into the weeks that OMNY counted for the cap, oldest first.
 * The days between them are split into weeks too, the last of which can be shorter.
 * A shorter one is left out if there's nothing to show, so not every date is in one.
 * `covered` is every date there's data for, in order.
 */
export function capCalendar(
  summary: Summary,
  covered: ReadonlySet<LocalDate>,
): DateSpan[] {
  const dates = [...covered];
  const [first] = dates;
  const last = dates.at(-1);
  if (!first || !last) {
    return [];
  }
  const tripDates = new Set(summary.trips.map(({ time }) => dateOf(time)));
  const spans: DateSpan[] = [];

  function fill(from: LocalDate, to: LocalDate): void {
    for (let start = from; start <= to; start = addDays(start, WEEK)) {
      const span = { start, end: earliest(to, addDays(start, WEEK - 1)) };
      const days = datesIn(span);
      if (
        days.length === WEEK ||
        days.some((date) => tripDates.has(date) || !covered.has(date))
      ) {
        spans.push(span);
      }
    }
  }

  let next = first;
  for (const week of chosenWeeks(summary)) {
    fill(next, addDays(week.start, -1));
    spans.push(week);
    next = addDays(week.end, 1);
  }
  fill(next, last);
  return spans;
}
