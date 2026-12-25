import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";

import {
  changeRides,
  FARE_CAP_PRESETS,
  type FareCap,
  type FareCapPreset,
  type FareCapResult,
  simulateFareCap,
} from "../core/fare-cap.ts";
import { fareFor } from "../core/fares.ts";
import type { Cents } from "../core/money.ts";
import type { Summary } from "../core/summary.ts";
import { realFares } from "../core/weekly-cap.ts";
import {
  fareCapDescription,
  fareCapLength,
  fareCapText,
  HALF_FARE_NOTE,
  PASS_NOTE,
} from "../display/fare-cap-text.ts";
import {
  formatCount,
  formatFares,
  formatMoney,
  formatRatio,
} from "../display/format.ts";
import { imageDates } from "../display/summary-image.ts";
import { Savable } from "./save.tsx";
import {
  type Address,
  type ChangeAddress,
  MAX_RIDE_CHANGE,
  MIN_RIDE_CHANGE,
} from "./address.ts";

/** Ones to start from and change. They come after the presets in the list. */
const NEW_CAPS: readonly FareCapPreset[] = [
  {
    name: "Make your own, for a number of days",
    cap: { days: 7, cap: 3500, fare: 300 },
  },
  {
    name: "Make your own, for each calendar month",
    cap: { days: "month", cap: 13500, fare: 300 },
  },
];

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

const toCents = (dollars: number): Cents => Math.round(dollars * 100);

interface EditorProps {
  readonly cap: FareCap;
  readonly onChange: (cap: FareCap) => void;
}

/** Only the numbers. Passes, weeks from Monday, and no cap are among the ones to add. */
function Editor({ cap, onChange }: EditorProps) {
  return (
    <div class="fields">
      {cap.fare !== null && !cap.isPass && (
        <NumberField
          label="Fare ($)"
          value={cap.fare / 100}
          max={100}
          step="0.01"
          onChange={(dollars) => onChange({ ...cap, fare: toCents(dollars) })}
        />
      )}
      {cap.cap !== null && (
        <>
          <NumberField
            label={cap.isPass ? "Price ($)" : "Cap ($)"}
            value={cap.cap / 100}
            max={10000}
            step="0.01"
            onChange={(dollars) => onChange({ ...cap, cap: toCents(dollars) })}
          />
          {cap.days !== "month" && (
            <NumberField
              label="Days"
              value={cap.days}
              max={366}
              step="1"
              onChange={(days) => onChange({ ...cap, days })}
            />
          )}
        </>
      )}
    </div>
  );
}

/** How much more or less than `than` something costs. */
function Difference({
  amount,
  than,
}: {
  readonly amount: Cents;
  readonly than: string;
}) {
  if (amount === 0) {
    return <span>the same as {than}</span>;
  }
  const text = formatMoney(Math.abs(amount));
  return (
    <span class={amount > 0 ? "bad" : "good"}>
      {text} {amount > 0 ? "more" : "less"} than {than}
    </span>
  );
}

function times(count: number): string {
  return `${formatCount(count)} ${count === 1 ? "time" : "times"}`;
}

/** Where it's from, how often it mattered, and what it takes to be worth it. */
function detailOf({ cap, capsHit, breakEvenRides }: FareCapResult): string {
  const text = fareCapText(cap);
  const preset = FARE_CAP_PRESETS.find(
    (preset) => fareCapText(preset.cap) === text,
  );
  return [
    ...(preset ? [`${preset.name}.`] : []),
    ...(cap.cap === null
      ? []
      : [
          cap.isPass
            ? `You'd have bought it ${times(capsHit)}.`
            : `You'd have reached it ${times(capsHit)}.`,
        ]),
    ...(breakEvenRides === null
      ? []
      : [
          `It saves money from ${formatCount(breakEvenRides)} rides in ${fareCapLength(cap)}.`,
        ]),
  ].join(" ");
}

interface OptionProps {
  readonly name: string;
  readonly detail: string;
  readonly cost: Cents;
  readonly difference?: ComponentChildren;
  readonly buttons?: ComponentChildren;
  /** Under the rest of it. */
  readonly children?: ComponentChildren;
}

function Option(props: OptionProps) {
  const { name, detail, cost, difference, buttons, children } = props;
  return (
    <li>
      <div class="option">
        <div>
          <strong>{name}</strong>
          <p class="note">{detail}</p>
        </div>
        <div class="cost">
          <strong>{formatMoney(cost)}</strong>
          {difference}
        </div>
        <div class="option-buttons">{buttons}</div>
      </div>
      {children}
    </li>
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
  /** Which one is being changed. */
  const [open, setOpen] = useState<number | null>(null);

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
    () => formatFares(summary.rides.map(fareFor)),
    [summary],
  );

  function add(cap: FareCap, isOpen: boolean): void {
    onChange({ caps: [...caps, cap] });
    setOpen(isOpen ? caps.length : null);
  }

  return (
    <section>
      <h2>Try other fares and caps</h2>
      <p>
        What your {formatCount(rides.length)} subway and bus rides would have
        cost if one of these had been the rule the whole time.
      </p>
      <Savable
        text={{
          title: "My Rides with Other Fares and Caps",
          notes: [
            `Subway and bus rides, ${imageDates(summary)}`,
            ...(rideChange === 0
              ? []
              : [
                  `Estimated for ${Math.abs(rideChange)}% ${rideChange > 0 ? "more" : "fewer"} rides`,
                ]),
          ],
        }}
      >
        <ul class="options" aria-label="Fares and caps">
          <Option
            name={rideChange === 0 ? "What you paid" : "With the real fares"}
            detail={`${realFareRange} a ride, with OMNY's cap at the time. You${rideChange === 0 ? "" : "'d have"} reached it ${times(real.weeksCapped)}.`}
            cost={real.fare}
          />
          {results.map((result, i) => {
            const name = fareCapDescription(result.cap);
            const isOpen = open === i;
            return (
              <Option
                key={i}
                name={name}
                detail={detailOf(result)}
                cost={result.cappedFare}
                difference={
                  <Difference
                    amount={result.cappedFare - real.fare}
                    than={rideChange === 0 ? "you paid" : "the real fares"}
                  />
                }
                buttons={
                  <>
                    {(result.cap.cap !== null || result.cap.fare !== null) && (
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        aria-label={`${isOpen ? "Done changing" : "Change"} ${name}`}
                        onClick={() => setOpen(isOpen ? null : i)}
                      >
                        {isOpen ? "Done" : "Change"}
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label={`Remove ${name}`}
                      onClick={() => {
                        onChange({
                          caps: caps.filter((_, other) => other !== i),
                        });
                        setOpen(null);
                      }}
                    >
                      Remove
                    </button>
                  </>
                }
              >
                {isOpen && (
                  <Editor
                    cap={result.cap}
                    onChange={(changed) =>
                      onChange({
                        caps: caps.map((cap, other) =>
                          other === i ? changed : cap,
                        ),
                      })
                    }
                  />
                )}
              </Option>
            );
          })}
        </ul>
      </Savable>
      {summary.halfFareRides > 0 && <p class="note">{HALF_FARE_NOTE}</p>}
      {results.some(({ cap }) => cap.isPass) && <p class="note">{PASS_NOTE}</p>}

      <label class="field add">
        <span>Compare another</span>
        <select
          value={-1}
          onChange={({ currentTarget }) => {
            const i = Number(currentTarget.value);
            const choice = [...FARE_CAP_PRESETS, ...NEW_CAPS][i];
            if (choice) {
              add(choice.cap, i >= FARE_CAP_PRESETS.length);
            }
            // Choosing the same one again should work too.
            currentTarget.value = "-1";
          }}
        >
          <option value={-1} disabled>
            Choose one…
          </option>
          {NEW_CAPS.map(({ name }, i) => (
            <option key={name} value={FARE_CAP_PRESETS.length + i}>
              {name}
            </option>
          ))}
          {FARE_CAP_PRESETS.map(({ name, cap }, i) => (
            <option key={name} value={i}>
              {name}: {fareCapDescription(cap)}
            </option>
          ))}
        </select>
      </label>

      <label class="slider">
        <span>
          What if you rode more or less?{" "}
          <strong>
            {rideChange === 0
              ? "The same"
              : `${Math.abs(rideChange)}% ${rideChange > 0 ? "more" : "fewer"} rides`}
          </strong>
          , which is {formatRatio(rides.length * 7, summary.days)} a week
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
          rode, evenly, and compares to what the real fares and caps would have
          cost for them.
        </p>
      )}
      <p class="note">
        These choices are in this page's address, so you can share it. Nothing
        from your files is.
      </p>
    </section>
  );
}
