import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";

import {
  changeRides,
  FARE_CAP_PRESETS,
  type FareCap,
  simulateFareCap,
} from "../core/fare-cap.ts";
import { fareOn } from "../core/fares.ts";
import type { Cents } from "../core/money.ts";
import type { Summary } from "../core/summary.ts";
import { dateOf } from "../core/time.ts";
import { realFares } from "../core/weekly-cap.ts";
import {
  fareCapName,
  fareCapText,
  PASS_NOTE,
} from "../display/fare-cap-text.ts";
import {
  formatCount,
  formatFares,
  formatMoney,
  formatPerRide,
  formatRatio,
} from "../display/format.ts";
import {
  type Address,
  type ChangeAddress,
  MAX_RIDE_CHANGE,
  MIN_RIDE_CHANGE,
} from "./address.ts";
import { Table } from "./table.tsx";

const NEW_CAP: FareCap = { days: 7, cap: 3500, fare: 300 };

interface NumberFieldProps {
  readonly label: string;
  readonly value: number;
  readonly max: number;
  readonly step: string;
  readonly onChange: (value: number) => void;
}

/** A number above 0. While what's typed isn't one, such as when it's empty, nothing changes. */
function NumberField({ label, value, max, step, onChange }: NumberFieldProps) {
  const format = (number: number) =>
    step === "1" ? String(number) : number.toFixed(2);
  const [text, setText] = useState(format(value));
  useEffect(() => {
    // Keep what's being typed, like `3.`, unless something else changed the number.
    setText((typed) => (Number(typed) === value ? typed : format(value)));
  }, [value]);
  const isValid = (typed: string) => {
    const number = Number(typed);
    const steps = number / Number(step);
    return (
      number > 0 && number <= max && Math.abs(steps - Math.round(steps)) < 1e-6
    );
  };
  return (
    <label class="field">
      <span>{label}</span>
      <input
        type="number"
        inputMode={step === "1" ? "numeric" : "decimal"}
        min={step}
        max={max}
        step={step}
        value={text}
        aria-invalid={!isValid(text)}
        onInput={({ currentTarget }) => {
          setText(currentTarget.value);
          if (isValid(currentTarget.value)) {
            onChange(Number(currentTarget.value));
          }
        }}
        onBlur={() => setText(format(value))}
      />
    </label>
  );
}

interface ChoiceProps<T extends string> {
  readonly legend: string;
  readonly name: string;
  readonly value: T;
  readonly options: readonly { readonly value: T; readonly name: string }[];
  readonly onChange: (value: T) => void;
}

function Choice<T extends string>(props: ChoiceProps<T>) {
  const { legend, name, value, options, onChange } = props;
  return (
    <fieldset class="field">
      <legend>{legend}</legend>
      <div class="choice">
        {options.map((option) => (
          <label key={option.value}>
            <input
              type="radio"
              name={name}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
            />
            <span>{option.name}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

const toCents = (dollars: number): Cents => Math.round(dollars * 100);

interface EditorProps {
  readonly cap: FareCap;
  readonly onChange: (cap: FareCap) => void;
}

function Editor({ cap, onChange }: EditorProps) {
  const kind = cap.cap === null ? "none" : cap.isPass ? "pass" : "cap";
  return (
    <div class="fields">
      <Choice
        legend="Kind"
        name="kind"
        value={kind}
        options={[
          { value: "cap", name: "Cap" },
          { value: "pass", name: "Pass" },
          { value: "none", name: "No cap" },
        ]}
        onChange={(value) =>
          onChange({
            ...cap,
            cap: value === "none" ? null : (cap.cap ?? 3500),
            isPass: value === "pass",
          })
        }
      />
      {cap.cap !== null && (
        <>
          <NumberField
            label={cap.isPass ? "Price ($)" : "Cap ($)"}
            value={cap.cap / 100}
            max={10000}
            step="0.01"
            onChange={(dollars) => onChange({ ...cap, cap: toCents(dollars) })}
          />
          <NumberField
            label="Days"
            value={cap.days}
            max={366}
            step="1"
            onChange={(days) => onChange({ ...cap, days })}
          />
          <Choice
            legend="Starts on"
            name="start"
            value={cap.fromMonday ? "monday" : "ride"}
            options={[
              { value: "ride", name: "First ride" },
              { value: "monday", name: "Monday" },
            ]}
            onChange={(value) =>
              onChange({ ...cap, fromMonday: value === "monday" })
            }
          />
        </>
      )}
      <Choice
        legend="Fare"
        name="fare"
        value={cap.fare === null ? "date" : "same"}
        options={[
          { value: "date", name: "Real, by date" },
          { value: "same", name: "Always the same" },
        ]}
        onChange={(value) =>
          onChange({ ...cap, fare: value === "date" ? null : 300 })
        }
      />
      {cap.fare !== null && (
        <NumberField
          label="Fare ($)"
          value={cap.fare / 100}
          max={100}
          step="0.01"
          onChange={(dollars) => onChange({ ...cap, fare: toCents(dollars) })}
        />
      )}
    </div>
  );
}

/** How much more or less than `baseline` something costs. */
function Difference({ amount }: { readonly amount: Cents }) {
  if (amount === 0) {
    return <>the same</>;
  }
  const text = formatMoney(Math.abs(amount));
  return amount > 0 ? (
    <span class="bad">{text} more</span>
  ) : (
    <span class="good">{text} less</span>
  );
}

function Select({
  label,
  value,
  onChange,
  children,
}: {
  readonly label: string;
  readonly value: number;
  readonly onChange: (value: number) => void;
  readonly children: ComponentChildren;
}) {
  return (
    <label class="field">
      <span>{label}</span>
      <select
        value={value}
        onChange={({ currentTarget }) => {
          onChange(Number(currentTarget.value));
          // Choosing the same one again should work too.
          currentTarget.value = String(value);
        }}
      >
        {children}
      </select>
    </label>
  );
}

interface FareCapsProps {
  readonly summary: Summary;
  readonly address: Address;
  readonly onChange: ChangeAddress;
}

/** Compare what rides would have cost with other fares and caps, which can all be changed. */
export function FareCaps({ summary, address, onChange }: FareCapsProps) {
  const { caps, rideChange } = address;
  const [selected, setSelected] = useState(0);
  const index = Math.min(selected, caps.length - 1);
  const cap = caps[index];

  const rides = useMemo(
    () => changeRides(summary.allRides, rideChange),
    [summary, rideChange],
  );
  const results = useMemo(
    () => caps.map((cap) => simulateFareCap(rides, cap, summary.range)),
    [summary, rides, caps],
  );
  const real = useMemo(
    () =>
      rideChange === 0
        ? { fare: summary.rideFare, weeksCapped: summary.weeksCapped }
        : realFares(rides, summary.range),
    [summary, rides, rideChange],
  );
  const realFareRange = useMemo(
    () => formatFares(summary.rides.map(({ time }) => fareOn(dateOf(time)))),
    [summary],
  );

  function add(cap: FareCap): void {
    onChange({ caps: [...caps, cap] });
    setSelected(caps.length);
  }

  return (
    <section>
      <h2>Try other fares and caps</h2>
      <p>
        What your subway and bus rides would have cost, without transfers, if
        something else had always been the rule.{" "}
        {rideChange === 0 ? "You averaged" : "With this change, you'd average"}{" "}
        {formatRatio(rides.length * 7, summary.days)} rides a week.
      </p>
      <Table
        label="Fares and caps"
        columns={[
          { header: "Cap" },
          { header: "Fare" },
          { header: "Cost", align: "right" },
          { header: rideChange === 0 ? "Than you paid" : "Than the real caps" },
          { header: "Per ride", align: "right" },
          { header: "Reached", align: "right" },
          { header: "Worth it from" },
        ]}
        rows={[
          {
            cells: [
              <strong>
                {rideChange === 0 ? "What you paid" : "Real caps"}
              </strong>,
              realFareRange,
              formatMoney(real.fare),
              "",
              formatPerRide(real.fare, rides.length),
              formatCount(real.weeksCapped),
              "",
            ],
          },
          ...results.map((result) => ({
            cells: [
              fareCapName(result.cap),
              formatFares(result.fares),
              formatMoney(result.cappedFare),
              <Difference amount={result.cappedFare - real.fare} />,
              formatPerRide(result.cappedFare, result.rides),
              result.cap.cap === null ? "" : formatCount(result.capsHit),
              result.breakEvenRides === null
                ? ""
                : `${formatCount(result.breakEvenRides)} rides in ${result.cap.days} ${result.cap.days === 1 ? "day" : "days"}`,
            ],
          })),
        ]}
      />
      {results.some(({ cap }) => cap.isPass) && <p class="note">{PASS_NOTE}</p>}

      <div class="fields">
        {cap && (
          <Select label="Change" value={index} onChange={setSelected}>
            {caps.map((cap, i) => (
              <option key={i} value={i}>
                {fareCapText(cap)}
              </option>
            ))}
          </Select>
        )}
        <Select
          label="Add"
          value={-1}
          onChange={(i) => add(FARE_CAP_PRESETS[i]?.cap ?? cap ?? NEW_CAP)}
        >
          <option value={-1} disabled>
            Choose one…
          </option>
          {FARE_CAP_PRESETS.map(({ name, cap }, i) => (
            <option key={name} value={i}>
              {name}: {fareCapText(cap)}
            </option>
          ))}
          <option value={FARE_CAP_PRESETS.length}>Your own</option>
        </Select>
        {cap && (
          <button
            type="button"
            onClick={() =>
              onChange({ caps: caps.filter((_, i) => i !== index) })
            }
          >
            Remove {fareCapName(cap)}
          </button>
        )}
      </div>
      {cap && (
        <Editor
          // Otherwise, a field would keep what was typed for another one.
          key={index}
          cap={cap}
          onChange={(changed) =>
            onChange({
              caps: caps.map((cap, i) => (i === index ? changed : cap)),
            })
          }
        />
      )}

      <label class="slider">
        <span>
          What if you rode more or less?{" "}
          <strong>
            {rideChange === 0
              ? "The same"
              : `${Math.abs(rideChange)}% ${rideChange > 0 ? "more" : "fewer"} rides`}
          </strong>
        </span>
        <input
          type="range"
          min={MIN_RIDE_CHANGE}
          max={MAX_RIDE_CHANGE}
          step={5}
          value={rideChange}
          onInput={({ currentTarget }) =>
            onChange({ rideChange: Number(currentTarget.value) })
          }
        />
      </label>
      {rideChange !== 0 && (
        <p class="note">
          This is only an estimate. It{" "}
          {rideChange > 0 ? "adds rides to" : "removes rides from"} the days you
          rode, evenly, and compares to what the real caps would have cost for
          them.
        </p>
      )}
      <p class="note">
        These choices are in this page's address, so you can share it. Nothing
        from your files is.
      </p>
    </section>
  );
}
