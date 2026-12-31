import { useRef, useState } from "react";
import type { ShittyUiSnapshot } from "@shittyui/core";
import { PortableResults } from "./PortableResults";

const script = "/guest-cache.js";
const prefix = "shittyui-guest-";

async function installed() {
  const registration = await navigator.serviceWorker.getRegistration("/");
  if (!registration) return false;
  const workers = [
    registration.active,
    registration.waiting,
    registration.installing,
  ];
  if (
    workers.some(
      (worker) => worker && worker.scriptURL !== location.origin + script,
    )
  ) {
    throw Error("Use a dedicated origin for the guest.");
  }
  return registration;
}

// A registration alone proves nothing. It exists while the first download is
// still running, and it outlives a removal while the worker controls a tab.
async function saved() {
  const registration = await installed();
  return (
    !!registration &&
    !!registration.active &&
    (await caches.keys()).some((name) => name.startsWith(prefix))
  );
}

async function enableOffline() {
  if (await saved()) return;
  const registration = await navigator.serviceWorker.register(script, {
    updateViaCache: "none",
  });
  const worker =
    registration.installing ?? registration.waiting ?? registration.active;
  if (!worker) throw Error("Unable to start the download.");
  await new Promise<void>((resolve, reject) => {
    function check() {
      if (worker!.state === "activated") resolve();
      else if (worker!.state === "redundant")
        reject(Error("Download failed. Check free space and the guest build."));
      else worker!.addEventListener("statechange", check, { once: true });
    }
    check();
  });
  if (await saved()) return;
  // Registering a removed worker revives it without another install, so there
  // is no copy. Only a page that it doesn't control can start a clean download.
  await registration.unregister();
  throw Error("Close other guest tabs, reload this page, then save again.");
}

async function removeOffline() {
  const registration = await installed();
  if (registration && !(await registration.unregister()))
    throw Error("Couldn’t remove the offline guest.");
  for (const name of await caches.keys()) {
    if (name.startsWith(prefix)) await caches.delete(name);
  }
}

export function GuestMenu({
  snapshot = null,
}: {
  snapshot?: ShittyUiSnapshot | null;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [message, setMessage] = useState("");
  const supported =
    window.isSecureContext &&
    "serviceWorker" in navigator &&
    "caches" in window;
  async function update(change = false) {
    if (!supported || busy) return;
    setBusy(true);
    setMessage("");
    try {
      if (change) {
        if (enabled) await removeOffline();
        else await enableOffline();
      }
      setEnabled(await saved());
    } catch (reason) {
      setMessage(
        reason instanceof Error
          ? reason.message
          : "Offline storage unavailable.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        className="mark"
        aria-label="Guest settings"
        title="Guest settings"
        onClick={() => {
          dialog.current?.showModal();
          void update();
        }}
      >
        ❯_
      </button>
      <dialog
        className="guest-settings"
        ref={dialog}
        aria-label="Guest settings"
      >
        <h2>Browser Linux</h2>
        <p>
          Potty runs Unkernel in a worker on this device. Leaving the page ends
          the guest and discards its files.
        </p>
        <p>
          WebAssembly JSPI{" "}
          {typeof WebAssembly !== "undefined" &&
          "Suspending" in WebAssembly &&
          "promising" in WebAssembly
            ? "available"
            : "unavailable"}{" "}
          · Worker {typeof Worker === "function" ? "available" : "unavailable"}
        </p>
        <h3>Offline startup</h3>
        <p>
          Save the app and guest runtime on this browser. Commands, output and
          guest files stay in memory. The browser may evict downloaded files.
        </p>
        {supported ? (
          <button
            className="run"
            disabled={busy}
            onClick={() => void update(true)}
          >
            {busy
              ? "Checking…"
              : enabled
                ? "Remove offline copy"
                : "Save for offline use"}
          </button>
        ) : (
          <p>
            Use a dedicated HTTPS or localhost origin with service workers
            enabled.
          </p>
        )}
        {message && <p role="alert">{message}</p>}
        <PortableResults snapshot={snapshot} />
        <button onClick={() => dialog.current?.close()}>Close</button>
      </dialog>
    </>
  );
}
