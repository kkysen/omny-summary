import { useState } from "preact/hooks";

/** A message to OMNY about odd charges, to read, copy, and send. */
export function CopyMessage({ message }: { readonly message: string }) {
  const [status, setStatus] = useState("");

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(message);
      setStatus("Copied.");
    } catch {
      // Some browsers don't allow it, but it can still be selected.
      setStatus("Your browser didn't allow that, so select the text below.");
    }
  }

  return (
    <>
      <div class="buttons">
        <button type="button" onClick={() => void copy()}>
          Copy a message to OMNY
        </button>
        <span class="note" role="status">
          {status}
        </span>
      </div>
      <details>
        <summary>Read the message</summary>
        <pre class="message">{message}</pre>
        <p class="note">
          It's only about rides that cost more than they should have. This page
          doesn't send it.
        </p>
      </details>
    </>
  );
}
