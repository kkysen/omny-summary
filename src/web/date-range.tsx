import { useEffect, useState } from "preact/hooks";

import { ALL_DATES, type DateRange, type LocalDate } from "../core/time.ts";
import { type ChangeAddress, parseRangeDate } from "./address.ts";

interface DateFieldProps {
  readonly label: string;
  readonly value: LocalDate | null;
  /** What it is without a value: the first or last date in the files. */
  readonly edge: LocalDate | null;
  /** The dates that the files cover. */
  readonly limits: DateRange;
  readonly onChange: (date: LocalDate | null) => void;
}

/** While a date is only partly typed, nothing changes. */
function DateField(props: DateFieldProps) {
  const { label, value, edge, limits, onChange } = props;
  const shown = value ?? edge ?? "";
  const [text, setText] = useState<string>(shown);
  useEffect(() => setText(shown), [shown]);
  return (
    <label class="field">
      <span>{label}</span>
      <input
        type="date"
        min={limits.from ?? undefined}
        max={limits.to ?? undefined}
        value={text}
        onInput={({ currentTarget }) => {
          const typed = currentTarget.value;
          setText(typed);
          const date = parseRangeDate(typed);
          if (date !== null) {
            // Without a limit, it moves along with new files.
            onChange(date === edge ? null : date);
          } else if (typed === "" && !currentTarget.validity.badInput) {
            onChange(null);
          }
        }}
        onBlur={() => setText(shown)}
      />
    </label>
  );
}

interface DateRangeChoiceProps {
  readonly range: DateRange;
  readonly limits: DateRange;
  readonly onChange: ChangeAddress;
}

/** Limit everything in the summary to some dates. */
export function DateRangeChoice(props: DateRangeChoiceProps) {
  const { range, limits, onChange } = props;
  const isAll = range.from === null && range.to === null;
  return (
    <section>
      <h2>Dates to count</h2>
      <div class="fields">
        <DateField
          label="From"
          value={range.from}
          edge={limits.from}
          limits={limits}
          onChange={(from) => onChange({ range: { ...range, from } })}
        />
        <DateField
          label="To"
          value={range.to}
          edge={limits.to}
          limits={limits}
          onChange={(to) => onChange({ range: { ...range, to } })}
        />
        <button
          type="button"
          disabled={isAll}
          onClick={() => onChange({ range: ALL_DATES })}
        >
          All dates
        </button>
      </div>
      <p class="note">
        Both days are counted. They start as the first and last ones in your
        files. If you change them, they're in this page's address.
      </p>
    </section>
  );
}
