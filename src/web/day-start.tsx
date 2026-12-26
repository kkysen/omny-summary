import { formatHour } from "../display/format.ts";
import type { Address, ChangeAddress } from "./address.ts";

/** Choose the hour that a day starts at, after some text that says so. */
export function DayStartChoice({
  address: { dayStart },
  onChange,
}: {
  readonly address: Address;
  readonly onChange: ChangeAddress;
}) {
  return (
    <select
      class="hour-choice"
      value={dayStart}
      onChange={({ currentTarget }) =>
        onChange({ dayStart: Number(currentTarget.value) })
      }
    >
      {Array.from({ length: 24 }, (_, hour) => (
        <option key={hour} value={hour}>
          {hour === 0 ? "midnight" : formatHour(hour)}
        </option>
      ))}
    </select>
  );
}
