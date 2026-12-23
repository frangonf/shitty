import { invoke, isTauri } from "@tauri-apps/api/core";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

const Joined = createContext<boolean | null>(null);
const prefix = "netbird://";
const field =
  "min-h-11 w-full rounded border border-zinc-700 bg-zinc-900 px-3 text-zinc-100";
const primary = "min-h-11 rounded bg-zinc-100 px-4 font-medium text-zinc-950";
type Vault = { available: boolean; saved: boolean };
type Enrollment = {
  managementUrl: string;
  setupKey: string;
  remember: boolean;
};
type Action = Enrollment | "save" | "reconnect" | "leave" | "forget";

async function status() {
  const [joined, vault] = await Promise.all([
    invoke<boolean | null>("netbird_status"),
    invoke<Vault>("netbird_vault_status"),
  ]);
  return { joined, ...vault };
}

export function NetBird({
  disabled,
  children,
}: {
  disabled: boolean;
  children: ReactNode;
}) {
  const [network, setNetwork] = useState<Vault & { joined: boolean | null }>({
    joined: null,
    available: false,
    saved: false,
  });
  const { joined, available, saved } = network;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState(false);
  const details = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    if (!isTauri() || !navigator.userAgent.includes("Android")) return;
    let active = true;
    void status().then(
      (result) => {
        if (active) setNetwork(result);
      },
      () => {
        if (active) setError("Could not check NetBird status.");
      },
    );
    return () => {
      active = false;
    };
  }, []);

  async function change(action: Action) {
    if (busy || disabled) return;
    setBusy(true);
    setError("");
    setConfirm(false);
    try {
      if (typeof action === "object") {
        const { remember, ...credentials } = action;
        await invoke("netbird_join", credentials);
        if (remember) await invoke("netbird_save");
      } else {
        await invoke("netbird_" + action);
      }
      if (details.current) details.current.open = false;
    } catch (reason) {
      setError(
        typeof reason === "string"
          ? reason
          : "Could not change NetBird connection.",
      );
    } finally {
      // Saving may have been cancelled after successful enrollment.
      try {
        setNetwork(await status());
      } catch {
        setError("Could not check NetBird status.");
      }
      setBusy(false);
    }
  }

  return (
    <Joined.Provider value={joined}>
      {(joined !== null || error) && (
        <details
          ref={details}
          onToggle={(event) => {
            if (!event.currentTarget.open) setConfirm(false);
          }}
          className="max-h-[55%] shrink-0 overflow-y-auto border-t border-zinc-800 px-3 py-1 text-sm"
        >
          <summary className="py-2">
            NetBird ·{" "}
            {busy
              ? "Working…"
              : joined
                ? "Joined"
                : saved
                  ? "Reconnect"
                  : "Join a network"}
          </summary>
          {error && (
            <p role="alert" className="py-2 text-red-300">
              {error}
            </p>
          )}
          {joined || saved ? (
            <fieldset disabled={busy || disabled} className="space-y-2 pb-2">
              {joined ? (
                <>
                  <p>Choose “Use NetBird” to pick a peer for SSH or Mosh.</p>
                  {saved ? (
                    <p className="text-xs text-zinc-400">
                      Identity saved on this device.
                    </p>
                  ) : (
                    available &&
                    !confirm && (
                      <button
                        className={primary}
                        type="button"
                        onClick={() => void change("save")}
                      >
                        Remember this device
                      </button>
                    )
                  )}
                </>
              ) : (
                !confirm && (
                  <>
                    <p>Unlock your saved NetBird identity to reconnect.</p>
                    <button
                      type="button"
                      className={primary}
                      disabled={!available}
                      onClick={() => void change("reconnect")}
                    >
                      Unlock and reconnect
                    </button>
                    {!available && (
                      <p>
                        Set up a secure screen lock to unlock your identity.
                      </p>
                    )}
                  </>
                )
              )}
              {confirm && (
                <p className="py-2 text-amber-300">
                  {joined
                    ? "All NetBird sessions will disconnect. " +
                      (saved
                        ? "Your saved identity stays on this device."
                        : "You’ll need another setup key to join again.")
                    : "This deletes the local identity. You’ll need another setup key. The peer stays in NetBird until removed by your administrator."}
                </p>
              )}
              <div>
                <button
                  type="button"
                  className="min-h-11 text-amber-300"
                  onClick={() =>
                    confirm
                      ? void change(joined ? "leave" : "forget")
                      : setConfirm(true)
                  }
                >
                  {joined
                    ? confirm
                      ? "Disconnect all NetBird sessions"
                      : "Leave NetBird"
                    : confirm
                      ? "Delete saved identity"
                      : "Forget this device"}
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
              </div>
            </fieldset>
          ) : (
            <EnrollmentForm
              disabled={disabled || busy || joined === null}
              available={available}
              onJoin={(action) => void change(action)}
            />
          )}
        </details>
      )}
      {children}
    </Joined.Provider>
  );
}

function EnrollmentForm({
  disabled,
  available,
  onJoin,
}: {
  disabled: boolean;
  available: boolean;
  onJoin: (action: Enrollment) => void;
}) {
  const [remember, setRemember] = useState(false);
  return (
    <form
      autoComplete="off"
      onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const server = form.elements.namedItem(
          "managementUrl",
        ) as HTMLInputElement;
        const key = form.elements.namedItem("setupKey") as HTMLInputElement;
        const setupKey = key.value.trim();
        key.value = "";
        onJoin({ remember, managementUrl: server.value.trim(), setupKey });
      }}
    >
      <fieldset disabled={disabled} className="space-y-2 pb-2">
        {available && (
          <label className="flex min-h-11 items-center gap-2">
            <input
              type="checkbox"
              checked={remember}
              onChange={(event) => setRemember(event.currentTarget.checked)}
            />
            Remember this device
          </label>
        )}
        <p className="text-xs text-zinc-400">
          {remember
            ? "Use a one-off setup key with ephemeral peers disabled. Unlock with your device to reconnect."
            : "For this app session only. Use a one-off key for an ephemeral peer."}
          {!available &&
            " Saving requires Android 11 or later with a secure screen lock."}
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
        <button type="submit" className={primary}>
          Join NetBird
        </button>
      </fieldset>
    </form>
  );
}

type Peer = { name: string; ip: string; status: string };

function PeerPicker({
  address,
  onSelect,
}: {
  address: string;
  onSelect: (ip: string) => void;
}) {
  const [peers, setPeers] = useState<Peer[]>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    void invoke<Peer[]>("netbird_peers")
      .then(
        (entries) => {
          if (active) setPeers(entries);
        },
        () => {
          if (active) {
            setPeers([]);
            setFailed(true);
          }
        },
      )
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [revision]);
  const filter = query.trim().toLowerCase();
  const matches = peers.filter(
    (p) => p.name.toLowerCase().includes(filter) || p.ip.includes(filter),
  );
  return (
    <div className="grid gap-1 pb-2 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span role="status">
          {loading
            ? "Finding peers…"
            : failed
              ? "Peer list unavailable"
              : peers.length === 0
                ? "No peers yet"
                : peers.length === 1
                  ? "1 peer"
                  : peers.length + " peers"}
        </span>
        <button
          type="button"
          className="min-h-11 text-amber-300"
          disabled={loading}
          onClick={() => {
            setQuery("");
            setLoading(true);
            setFailed(false);
            setRevision((value) => value + 1);
          }}
        >
          Refresh
        </button>
      </div>
      {peers.length > 0 && (
        <>
          {peers.length > 6 && (
            <input
              className={field}
              placeholder="Search name or IP"
              aria-label="Search NetBird peers"
              autoCapitalize="none"
              autoCorrect="off"
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.preventDefault();
              }}
            />
          )}
          <select
            className={field + " min-w-0"}
            aria-label="NetBird peer"
            disabled={loading || matches.length === 0}
            value={matches.some((p) => p.ip === address) ? address : ""}
            onChange={(event) => onSelect(event.currentTarget.value)}
          >
            <option value="" disabled>
              {matches.length === 0 ? "No matching peers" : "Select a peer"}
            </option>
            {matches.map((p) => (
              <option key={p.ip} value={p.ip}>
                {p.name ? p.name + " · " : ""}
                {p.ip} · {p.status}
              </option>
            ))}
          </select>
        </>
      )}
    </div>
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
  const joined = useContext(Joined);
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
      {(joined !== null || routed) && (
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={routed}
            onChange={() => update(routed ? address : prefix + address)}
          />
          {/* Maestro drops bare text that follows an input in its label. */}
          <span>Use NetBird</span>
        </label>
      )}
      {routed && joined && (
        <PeerPicker address={address} onSelect={(ip) => update(prefix + ip)} />
      )}
      {routed && joined === false && (
        <p className="text-xs text-zinc-400">
          Open NetBird above to join or reconnect.
        </p>
      )}
    </div>
  );
}
