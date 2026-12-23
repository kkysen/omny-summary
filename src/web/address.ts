import { COMPARED_CAPS, type FareCap } from "../core/fare-cap.ts";
import { fareCapText, parseFareCap } from "../display/fare-cap-text.ts";

/**
 * The choices kept in the page's address, so they can be shared.
 * Never put anything from the user's files in here.
 */
export interface Address {
  readonly caps: readonly FareCap[];
  /** How many more rides to estimate, in percent. */
  readonly rideChange: number;
}

export type ChangeAddress = (change: Partial<Address>) => void;

export const MIN_RIDE_CHANGE = -90;
export const MAX_RIDE_CHANGE = 100;
/** More would only make the page slow. */
const MAX_CAPS = 20;

const DEFAULT: Address = { caps: COMPARED_CAPS, rideChange: 0 };

function capTexts(caps: readonly FareCap[]): string[] {
  return caps.map(fareCapText);
}

/** What's after the `#`, which browsers don't send to the server. Only has what isn't the default. */
export function formatAddress({ caps, rideChange }: Address): string {
  const params = new URLSearchParams();
  const texts = capTexts(caps);
  if (texts.join() !== capTexts(DEFAULT.caps).join()) {
    for (const text of texts.length === 0 ? ["none"] : texts) {
      params.append("cap", text);
    }
  }
  if (rideChange !== DEFAULT.rideChange) {
    params.set("rides", String(rideChange));
  }
  return params.toString();
}

/** Anything that isn't right is left out, since people can change links by hand. */
export function parseAddress(hash: string): Address {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const rideChange = Number(params.get("rides") ?? DEFAULT.rideChange);
  const isValid =
    Number.isInteger(rideChange) &&
    rideChange >= MIN_RIDE_CHANGE &&
    rideChange <= MAX_RIDE_CHANGE;
  return {
    caps: params.has("cap")
      ? params
          .getAll("cap")
          .flatMap((text) => parseFareCap(text) ?? [])
          .slice(0, MAX_CAPS)
      : DEFAULT.caps,
    rideChange: isValid ? rideChange : DEFAULT.rideChange,
  };
}
