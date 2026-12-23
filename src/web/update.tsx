import { useEffect, useState } from "preact/hooks";

/** Install the service worker, and call `onUpdate` with each new version of it once it's ready to be used. */
async function watchForUpdates(
  onUpdate: (worker: ServiceWorker) => void,
  signal: AbortSignal,
): Promise<void> {
  const registration = await navigator.serviceWorker.register("./sw.js");

  function watch(worker: ServiceWorker | null): void {
    const check = () => {
      // Without an active one, this is the first install, not an update.
      if (worker?.state === "installed" && registration.active) {
        onUpdate(worker);
      }
    };
    check();
    worker?.addEventListener("statechange", check, { signal });
  }

  watch(registration.waiting);
  watch(registration.installing);
  registration.addEventListener(
    "updatefound",
    () => watch(registration.installing),
    { signal },
  );

  // Browsers check for updates when a page opens, but a tab can stay open for days.
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.visibilityState === "visible") {
        // This fails offline, and the next check is soon enough.
        registration.update().catch(console.warn);
      }
    },
    { signal },
  );
}

function reloadTo(worker: ServiceWorker): void {
  const check = () => {
    // It can be active already, if another tab reloaded to it first.
    if (worker.state === "activated") {
      location.reload();
    }
  };
  check();
  worker.addEventListener("statechange", check);
  worker.postMessage("activate");
}

/** Say when there's a new version, and reload to it on a tap. */
export function Update({
  losesFiles,
}: {
  /** If there are files that would have to be added again. */
  readonly losesFiles: boolean;
}) {
  const [worker, setWorker] = useState<ServiceWorker | null>(null);

  useEffect(() => {
    // Some browsers don't have it in private windows.
    if (!("serviceWorker" in navigator)) {
      return;
    }
    const controller = new AbortController();
    // The website still works without it.
    watchForUpdates(setWorker, controller.signal).catch(console.warn);
    return () => controller.abort();
  }, []);

  return (
    worker && (
      <div class="update" role="status">
        <span>
          New version available.
          {losesFiles && " You'd have to add your files again."}
        </span>{" "}
        <button type="button" onClick={() => reloadTo(worker)}>
          Reload
        </button>
      </div>
    )
  );
}
