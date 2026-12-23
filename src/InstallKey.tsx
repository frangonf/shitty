import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import type { VaultKey } from "./SavedServers";

const action =
  "min-h-11 rounded border border-zinc-700 px-3 text-sm disabled:opacity-50";
export function InstallKey({
  sessionId,
  destination,
}: {
  sessionId: number;
  destination: string;
}) {
  const [keys, setKeys] = useState<VaultKey[] | null>(null);
  const [id, setId] = useState("");
  const [password, setPassword] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  const key = keys?.find((k) => k.id === id);
  useEffect(() => {
    function lock() {
      generation.current++;
      setKeys(null);
      setId("");
      setPassword("");
      setNote("");
    }
    window.addEventListener("shitty:vault-locked", lock);
    return () => window.removeEventListener("shitty:vault-locked", lock);
  }, []);
  async function select() {
    const request = generation.current;
    setBusy(true);
    try {
      const vault = await invoke<{ keys: VaultKey[]; unlocked: boolean }>(
        "server_vault_status",
      );
      if (request !== generation.current) return;
      if (!vault.unlocked) {
        setNote("Unlock Saved servers first.");
        return;
      }
      setKeys(vault.keys);
      setNote(
        vault.keys.length ? "" : "Generate a key in Saved servers first.",
      );
    } catch {
      if (request === generation.current) setNote("Vault unavailable.");
    } finally {
      setBusy(false);
    }
  }
  async function install() {
    if (!key) return;
    setBusy(true);
    setNote("Installing and checking a separate key login…");
    setPassword("");
    try {
      await invoke("install_public_key", {
        sessionId,
        id: key.id,
        fingerprint: key.fingerprint,
        confirmed: true,
        passphrase: password || null,
      });
      setNote(
        "Key login verified. You can now edit Saved servers to switch to this key. Password access is unchanged.",
      );
      setId("");
      setKeys(null);
    } catch (reason) {
      setNote(String(reason));
    } finally {
      setBusy(false);
    }
  }
  return (
    <fieldset disabled={busy} className="my-2 grid min-w-0 gap-2 text-sm">
      {keys === null ? (
        <button className={action} onClick={() => void select()}>
          Install public key
        </button>
      ) : (
        <>
          <select
            aria-label="Public key to install"
            className="min-h-11 min-w-0 rounded bg-zinc-800 px-2"
            value={id}
            onChange={(event) => {
              setPassword("");
              setId(event.target.value);
            }}
          >
            <option value="">Choose SSH key</option>
            {keys.map((k) => (
              <option key={k.id} value={k.id}>
                {k.name}
              </option>
            ))}
          </select>
          {key && (
            <>
              <p className="break-all">
                Add {key.name} to ~/.ssh/authorized_keys for{" "}
                <strong>{destination}</strong>? This restricts .ssh and
                authorized_keys to their owner.
              </p>
              {key.publicKey && (
                <p className="break-all">
                  Server must accept{" "}
                  <code>{key.publicKey.split(" ", 1)[0]}</code>.
                </p>
              )}
              <code className="break-all">{key.fingerprint}</code>
              {key.needsPassphrase !== false && (
                <input
                  type="password"
                  autoComplete="off"
                  className={action}
                  placeholder="Key passphrase"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
              )}
              <button className={action} onClick={() => void install()}>
                Confirm installation and verify login
              </button>
            </>
          )}
          <button
            className={action}
            onClick={() => {
              setKeys(null);
              setId("");
              setPassword("");
              setNote("");
            }}
          >
            Cancel
          </button>
        </>
      )}
      {note && <p role="status">{note}</p>}
    </fieldset>
  );
}
