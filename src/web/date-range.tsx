import { useEffect, useState } from "preact/hooks";

import { ALL_DATES, type DateRange, type LocalDate } from "../core/time.ts";
import { type ChangeAddress, parseRangeDate } from "./address.ts";

interface DateFieldProps {
  readonly label: string;
  readonly value: LocalDate | null;
  /** The dates that the files cover. */
  readonly limits: DateRange;
  readonly onChange: (date: LocalDate | null) => void;
}

/** While a date is only partly typed, nothing changes. */
function DateField({ label, value, limits, onChange }: DateFieldProps) {
  const [text, setText] = useState<string>(value ?? "");
  useEffect(() => setText(value ?? ""), [value]);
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
            onChange(date);
          } else if (typed === "" && !currentTarget.validity.badInput) {
            onChange(null);
          }
        }}
        onBlur={() => setText(value ?? "")}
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
          limits={limits}
          onChange={(from) => onChange({ range: { ...range, from } })}
        />
        <DateField
          label="To"
          value={range.to}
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
        Both days are counted. Leave either one empty for no limit. The dates
        you choose are in this page's address.
      </p>
    </section>
  );
}
