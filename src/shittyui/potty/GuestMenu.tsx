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
// Files from a failed or newer download don't help the active worker, so ask
// it about its own copy. Treat no answer as no copy.
async function saved() {
  const registration = await installed();
  const active = registration && registration.active;
  if (!active) return false;
  return new Promise<boolean>((resolve) => {
    const { port1, port2 } = new MessageChannel();
    const finish = (answer: boolean) => {
      window.clearTimeout(timer);
      port1.close();
      resolve(answer);
    };
    const timer = window.setTimeout(() => finish(false), 3000);
    port1.onmessage = (event) => finish(event.data === true);
    active.postMessage("saved", [port2]);
  });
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
    let timer: number | undefined;
    function check() {
      window.clearTimeout(timer);
      if (worker!.state === "activated") return resolve();
      if (worker!.state === "redundant")
        return reject(
          Error("Download failed. Check free space and the guest build."),
        );
      worker!.addEventListener("statechange", check, { once: true });
      // A finished download waits for as long as an older worker controls any
      // tab. Without one it activates at once, so stop waiting soon.
      if (worker!.state === "installed")
        timer = window.setTimeout(() => {
          worker!.removeEventListener("statechange", check);
          resolve();
        }, 2000);
    }
    check();
  });
  if (await saved()) return;
  // Registering a removed worker revives it without another install, and an
  // older worker can keep a new one waiting. Either way there is no copy. Only a page that it doesn't control can start a clean download.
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
