import { invoke, isTauri } from "@tauri-apps/api/core";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

const Available = createContext(false);
const prefix = "netbird://";
const field =
  "min-h-11 w-full rounded border border-zinc-700 bg-zinc-900 px-3 text-zinc-100";

export function NetBird({
  disabled,
  children,
}: {
  disabled: boolean;
  children: ReactNode;
}) {
  const [joined, setJoined] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState(false);
  const details = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    if (!isTauri() || !navigator.userAgent.includes("Android")) return;
    let active = true;
    void invoke<boolean | null>("netbird_status").then(
      (value) => {
        if (active) setJoined(value);
      },
      () => {
        if (active) setError("Could not check NetBird status.");
      },
    );
    return () => {
      active = false;
    };
  }, []);

  async function change(credentials?: {
    managementUrl: string;
    setupKey: string;
  }) {
    if (busy || disabled) return;
    setBusy(true);
    setError("");
    setConfirm(false);
    try {
      if (credentials) await invoke("netbird_join", credentials);
      else await invoke("netbird_leave");
      setJoined(Boolean(credentials));
      if (details.current) details.current.open = false;
    } catch (reason) {
      // Only native, fixed diagnostics reach the UI.
      setError(
        typeof reason === "string"
          ? reason
          : "Could not change NetBird connection.",
      );
      try {
        setJoined(await invoke<boolean | null>("netbird_status"));
      } catch {
        setError("Could not check NetBird status.");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Available.Provider value={joined !== null}>
      {(joined !== null || error) && (
        <details
          ref={details}
          onToggle={(event) => {
            if (!event.currentTarget.open) setConfirm(false);
          }}
          className="max-h-[55%] shrink-0 overflow-y-auto border-t border-zinc-800 px-3 py-1 text-sm"
        >
          <summary className="py-2">
            NetBird · {busy ? "Working…" : joined ? "Joined" : "Join a network"}
          </summary>
          {error && (
            <p role="alert" className="py-2 text-red-300">
              {error}
            </p>
          )}
          {joined ? (
            <>
              <p>
                Choose “Use NetBird” and enter a peer IPv4 address. SSH and Mosh
                use the embedded relay.
              </p>
              {confirm && (
                <p className="py-2 text-amber-300">
                  Leaving disconnects all NetBird sessions. You’ll need another
                  setup key to join again.
                </p>
              )}
              <button
                type="button"
                className="min-h-11 text-amber-300"
                disabled={busy || disabled}
                onClick={() => (confirm ? void change() : setConfirm(true))}
              >
                {confirm ? "Disconnect all NetBird sessions" : "Leave NetBird"}
              </button>
              {confirm && (
                <button
                  type="button"
                  className="ml-4 min-h-11"
                  onClick={() => setConfirm(false)}
                >
                  Cancel
                </button>
              )}
            </>
          ) : (
            <form
              autoComplete="off"
              onSubmit={(event) => {
                event.preventDefault();
                const form = event.currentTarget;
                const server = form.elements.namedItem(
                  "managementUrl",
                ) as HTMLInputElement;
                const key = form.elements.namedItem(
                  "setupKey",
                ) as HTMLInputElement;
                const setupKey = key.value.trim();
                key.value = "";
                void change({
                  managementUrl: server.value.trim(),
                  setupKey,
                });
              }}
            >
              <fieldset
                disabled={disabled || busy || joined === null}
                className="space-y-2 pb-2"
              >
                <p className="text-xs text-zinc-400">
                  For this app only. Use a one-off setup key for an ephemeral
                  peer. Closing the app process or leaving discards its
                  identity.
                </p>
                <label className="grid gap-1">
                  Management URL
                  <input
                    name="managementUrl"
                    type="url"
                    required
                    autoCapitalize="none"
                    autoCorrect="off"
                    maxLength={2048}
                    className={field}
                    defaultValue="https://api.netbird.io:443"
                  />
                </label>
                <label className="grid gap-1">
                  NetBird setup key
                  <input
                    name="setupKey"
                    type="password"
                    autoComplete="off"
                    autoCapitalize="none"
                    autoCorrect="off"
                    required
                    maxLength={1024}
                    className={field}
                  />
                </label>
                <button
                  type="submit"
                  className="min-h-11 rounded bg-zinc-100 px-4 font-medium text-zinc-950"
                >
                  {busy ? "Joining…" : "Join NetBird"}
                </button>
              </fieldset>
            </form>
          )}
        </details>
      )}
      {children}
    </Available.Provider>
  );
}

// Encode the route in the existing host field so the Android vault's
// destination comparison and the SSH known-host store both include it.
export function HostField({
  value,
  onChange,
  defaultValue = "",
  className,
  labelClass = "grid gap-1 text-sm",
}: {
  value?: string;
  onChange?: (host: string) => void;
  defaultValue?: string;
  className: string;
  labelClass?: string;
}) {
  const available = useContext(Available);
  const [local, setLocal] = useState(defaultValue);
  const host = value ?? local;
  const update = onChange ?? setLocal;
  const routed = host.startsWith(prefix);
  const address = routed ? host.slice(prefix.length) : host;
  return (
    <div className="min-w-0">
      <label className={labelClass}>
        {routed ? "Peer IPv4" : "Host"}
        <input
          className={className}
          value={address}
          required
          maxLength={routed ? 15 : 1024}
          onChange={(event) =>
            update((routed ? prefix : "") + event.currentTarget.value)
          }
          placeholder={routed ? "100.64.0.1" : "server.example.com"}
          autoCapitalize="none"
          autoCorrect="off"
        />
      </label>
      {value === undefined && <input type="hidden" name="host" value={host} />}
      {(available || routed) && (
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={routed}
            onChange={() => update(routed ? address : prefix + address)}
          />
          Use NetBird
        </label>
      )}
    </div>
  );
}
