import { useEffect, useRef, useState } from "preact/hooks";

import {
  type Address,
  type ChangeAddress,
  formatAddress,
  parseAddress,
} from "./address.ts";

/** How long to wait for more changes, since browsers limit how often the address can change. */
const DELAY = 250;

/** The choices in the address bar, which change along with it. */
export function useAddress(): [Address, ChangeAddress] {
  const [address, setAddress] = useState(() => parseAddress(location.hash));
  const latest = useRef(address);
  const timer = useRef<number>(undefined);

  useEffect(() => {
    const read = () => {
      clearTimeout(timer.current);
      latest.current = parseAddress(location.hash);
      setAddress(latest.current);
    };
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);

  function change(changes: Partial<Address>): void {
    latest.current = { ...latest.current, ...changes };
    setAddress(latest.current);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      const hash = formatAddress(latest.current);
      // Each step of a slider shouldn't be a page to go back to.
      history.replaceState(
        null,
        "",
        hash === "" ? location.pathname : `#${hash}`,
      );
    }, DELAY);
  }

  return [address, change];
}
