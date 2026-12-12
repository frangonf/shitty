import { invoke, isTauri } from "@tauri-apps/api/core";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  resolveTestConnectionDefaults,
  type TestConnectionDefaults,
} from "./testConnectionDefaults";
import shittyLogo from "../src-tauri/icons/128x128@2x.png";

import {
  DEFAULT_GRID,
  type Authentication,
  type ConnectOptions,
  type KeyListing,
  type SavedKey,
} from "./connection";

const TEST_CONNECTION_DEFAULTS = resolveTestConnectionDefaults(import.meta.env);

export function ConnectionForm({
  disabled,
  onConnect,
  defaults = TEST_CONNECTION_DEFAULTS,
}: {
  disabled: boolean;
  onConnect: (options: ConnectOptions) => Promise<void>;
  defaults?: TestConnectionDefaults;
}) {
  const [host, setHost] = useState(defaults.host);
  const [port, setPort] = useState(defaults.port);
  const [username, setUsername] = useState(defaults.username);
  const [password, setPassword] = useState("");
  const [privateKey, setPrivateKey] = useState("");
  const [keyError, setKeyError] = useState<string | null>(null);
  const [passphrase, setPassphrase] = useState("");
  const [method, setMethod] = useState<"password" | "privateKey">("password");
  const [submitting, setSubmitting] = useState(false);
  const [keyListing, setKeyListing] = useState<KeyListing>({
    available: false,
    keys: [],
  });
  const [keyId, setKeyId] = useState("");
  const [keyName, setKeyName] = useState("");
  const [keyBusy, setKeyBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [importing, setImporting] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const fileReader = useRef<FileReader | null>(null);
  const busy = !isTauri() || disabled || submitting || keyBusy || importing;
  useEffect(
    () => () => {
      fileReader.current?.abort();
    },
    [],
  );

  useEffect(() => {
    const form = formRef.current;
    if (!form || typeof ResizeObserver === "undefined") return;
    let previousHeight = form.clientHeight;
    const observer = new ResizeObserver(() => {
      const height = form.clientHeight;
      const shrank = height < previousHeight;
      previousHeight = height;
      if (!shrank) return;

      const field = form.querySelector("input:focus, textarea:focus");
      if (!field) return;
      const bounds = field.getBoundingClientRect();
      if (bounds.height > height) return;

      const top = form.getBoundingClientRect().top + form.clientTop;
      const bottom = top + height;
      if (bounds.bottom > bottom) {
        form.scrollTop += bounds.bottom - bottom;
      } else if (bounds.top < top) {
        form.scrollTop += bounds.top - top;
      }
    });
    observer.observe(form);
    return () => observer.disconnect();
  }, []);

  const deleteKey = async () => {
    if (busy) return;
    setKeyBusy(true);
    setKeyError(null);
    try {
      await invoke("key_store_delete", { id: keyId });
      setKeyListing((current) => ({
        ...current,
        keys: current.keys.filter((key) => key.id !== keyId),
      }));
      setKeyId("");
      setPassphrase("");
      setConfirmDelete(false);
    } catch (error) {
      setKeyError(String(error));
    } finally {
      setKeyBusy(false);
    }
  };

  const saveKey = async () => {
    if (busy) return;
    setKeyBusy(true);
    setKeyError(null);
    try {
      const saved = await invoke<SavedKey>("key_store_save", {
        request: { name: keyName, privateKey, passphrase: passphrase || null },
      });
      setKeyListing((current) => ({
        ...current,
        keys: [...current.keys, saved],
      }));
      setKeyId(saved.id);
      setPrivateKey("");
      setPassphrase("");
      setKeyName("");
    } catch (error) {
      setKeyError(String(error));
    } finally {
      setKeyBusy(false);
    }
  };
  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    void invoke<KeyListing>("key_store_list")
      .then((listing) => {
        if (active) setKeyListing(listing);
      })
      .catch(() => {
        if (active) setKeyError("Could not list saved keys.");
      });
    return () => {
      active = false;
    };
  }, []);

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (busy) return;
    const authentication: Authentication =
      method === "password"
        ? { type: "password", password }
        : keyId
          ? { type: "savedKey", keyId, passphrase: passphrase || null }
          : {
              type: "privateKey",
              privateKey,
              passphrase: passphrase || null,
            };
    setSubmitting(true);
    void onConnect({
      host,
      port: Number(port),
      username,
      authentication,
      ...DEFAULT_GRID,
    })
      .catch(() =>
        setKeyError(
          "Could not connect. Check the connection details and credentials.",
        ),
      )
      .finally(() => {
        setPassword("");
        setPrivateKey("");
        setPassphrase("");
        setSubmitting(false);
      });
  };

  const input =
    "min-w-0 rounded border border-zinc-700 bg-zinc-900 px-3 py-2 text-base text-zinc-100 outline-none focus:border-amber-500";

  return (
    <form
      ref={formRef}
      className="grid min-h-0 gap-2 overflow-y-auto border-t border-zinc-800 bg-zinc-950 p-3 sm:grid-cols-[minmax(0,2fr)_6rem_minmax(0,1.3fr)]"
      onSubmit={submit}
    >
      {!isTauri() && (
        <p className="text-sm text-zinc-300 sm:col-span-3">
          Browser preview. Use the desktop or Android app to connect over SSH.
        </p>
      )}
      <fieldset disabled={busy} className="contents">
        <div className="flex items-center gap-3 pb-1 sm:col-span-3">
          <img
            src={shittyLogo}
            alt="shitty logo"
            className="h-20 w-20 shrink-0 object-contain"
          />
          <div>
            <h2 className="font-semibold text-zinc-100">Connect to a host</h2>
            <p className="text-sm text-zinc-400">SSH into your machine</p>
          </div>
        </div>
        <label className="grid gap-1 text-xs text-zinc-400">
          Host
          <input
            className={input}
            value={host}
            onChange={(event) => setHost(event.currentTarget.value)}
            placeholder="server.example.com"
            required
            autoCapitalize="none"
            autoCorrect="off"
          />
        </label>
        <label className="grid gap-1 text-xs text-zinc-400">
          Port
          <input
            className={input}
            value={port}
            onChange={(event) => setPort(event.currentTarget.value)}
            type="number"
            min="1"
            max="65535"
            required
            inputMode="numeric"
          />
        </label>
        <label className="grid gap-1 text-xs text-zinc-400">
          Username
          <input
            className={input}
            value={username}
            onChange={(event) => setUsername(event.currentTarget.value)}
            required
            autoCapitalize="none"
            autoCorrect="off"
          />
        </label>
        <div
          className="flex gap-2 sm:col-span-3"
          role="group"
          aria-label="Authentication method"
        >
          {(["password", "privateKey"] as const).map((value) => (
            <button
              key={value}
              type="button"
              className={`rounded px-3 py-1.5 text-sm ${
                method === value
                  ? "bg-amber-600 text-white"
                  : "bg-zinc-800 text-zinc-300"
              }`}
              onClick={() => setMethod(value)}
            >
              {value === "password" ? "Password" : "Private key"}
            </button>
          ))}
        </div>
        {method === "password" ? (
          <label className="grid gap-1 text-xs text-zinc-400 sm:col-span-2">
            Password
            <input
              className={input}
              value={password}
              onChange={(event) => setPassword(event.currentTarget.value)}
              type="password"
              required
              autoComplete="current-password"
              autoFocus={defaults.configured}
            />
          </label>
        ) : (
          <>
            {keyListing.keys.length > 0 && (
              <label className="grid gap-1 text-xs text-zinc-400 sm:col-span-3">
                Saved key
                <select
                  className={input}
                  value={keyId}
                  onChange={(event) => {
                    setKeyId(event.currentTarget.value);
                    setConfirmDelete(false);
                    setPrivateKey("");
                    setPassphrase("");
                  }}
                >
                  <option value="">Import or paste a key</option>
                  {keyListing.keys.map((key) => (
                    <option key={key.id} value={key.id}>
                      {key.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {keyId && (
              <p className="text-xs break-all text-zinc-400 sm:col-span-3">
                {keyListing.keys.find((key) => key.id === keyId)?.fingerprint}
                <br />
                Device authentication is required the first time this key is
                used after opening shitty.
              </p>
            )}
            {keyId && (
              <div className="flex gap-2 sm:col-span-3">
                {confirmDelete ? (
                  <>
                    <button
                      type="button"
                      className="rounded bg-red-900 px-3 py-2 text-sm text-white"
                      disabled={keyBusy}
                      onClick={() => void deleteKey()}
                    >
                      Confirm delete
                    </button>
                    <button
                      type="button"
                      className="rounded bg-zinc-800 px-3 py-2 text-sm text-zinc-100"
                      onClick={() => setConfirmDelete(false)}
                    >
                      Cancel
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="rounded bg-zinc-800 px-3 py-2 text-sm text-zinc-100"
                    onClick={() => setConfirmDelete(true)}
                  >
                    Delete saved key
                  </button>
                )}
              </div>
            )}
            {!keyId && (
              <>
                <label className="grid gap-1 text-xs text-zinc-400 sm:col-span-3">
                  Import private-key file
                  <input
                    type="file"
                    onChange={(event) => {
                      const file = event.currentTarget.files?.[0];
                      event.currentTarget.value = "";
                      if (!file) return;
                      if (file.size > 1024 * 1024) {
                        setKeyError("Private-key files must be at most 1 MiB.");
                        return;
                      }
                      const reader = new FileReader();
                      fileReader.current = reader;
                      setImporting(true);
                      reader.onloadend = () => {
                        fileReader.current = null;
                        setImporting(false);
                      };
                      reader.onload = () => {
                        const text =
                          typeof reader.result === "string"
                            ? reader.result
                            : "";
                        const envelope = text
                          .trim()
                          .match(
                            /^-----BEGIN ((?:OPENSSH |RSA |EC |DSA |ENCRYPTED )?PRIVATE KEY)-----\r?\n[\s\S]+\r?\n-----END \1-----$/,
                          );
                        if (!envelope) {
                          setKeyError(
                            "Choose an OpenSSH or PEM private key, not a public key. The key will be validated before saving or authenticating.",
                          );
                          return;
                        }
                        setPrivateKey(text);
                        setPassphrase("");
                        setKeyError(null);
                      };
                      reader.onerror = () =>
                        setKeyError("Could not read the private-key file.");
                      reader.readAsText(file);
                    }}
                  />
                </label>
                <label className="grid gap-1 text-xs text-zinc-400 sm:col-span-2">
                  OpenSSH private key
                  <textarea
                    className={`${input} max-h-28 min-h-20 resize-y font-mono text-xs`}
                    value={privateKey}
                    onChange={(event) =>
                      setPrivateKey(event.currentTarget.value)
                    }
                    required
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                  />
                </label>
                {keyListing.available ? (
                  <div className="grid gap-2 sm:col-span-3">
                    <label className="grid gap-1 text-xs text-zinc-400">
                      Key name
                      <input
                        aria-label="Key name"
                        className={input}
                        value={keyName}
                        maxLength={100}
                        onChange={(event) =>
                          setKeyName(event.currentTarget.value)
                        }
                      />
                    </label>
                    <button
                      type="button"
                      className="rounded bg-zinc-800 px-3 py-2 text-sm text-zinc-100 disabled:opacity-50"
                      disabled={
                        keyBusy || !keyName.trim() || !privateKey.trim()
                      }
                      onClick={() => void saveKey()}
                    >
                      Save key on this device
                    </button>
                  </div>
                ) : (
                  <p className="text-xs text-zinc-400 sm:col-span-3">
                    Saving keys requires Android 11+ and a secure screen lock.
                    Import or paste a key for this connection instead.
                  </p>
                )}
              </>
            )}
            {keyError && (
              <p role="alert" className="text-sm text-red-400 sm:col-span-3">
                {keyError}
              </p>
            )}
            <label className="grid gap-1 text-xs text-zinc-400">
              Passphrase (optional)
              <input
                className={input}
                value={passphrase}
                onChange={(event) => setPassphrase(event.currentTarget.value)}
                type="password"
              />
            </label>
          </>
        )}
        <button
          type="submit"
          className="rounded bg-amber-600 px-4 py-2 font-semibold text-white active:bg-amber-500 disabled:opacity-50 sm:col-start-3"
          disabled={
            busy ||
            (method === "privateKey" && !!keyId && !keyListing.available)
          }
        >
          {submitting ? "Connecting…" : "Connect"}
        </button>
      </fieldset>
    </form>
  );
}
