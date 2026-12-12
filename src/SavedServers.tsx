import { copyTextToClipboard } from "./terminal/clipboard";
import { invoke, isTauri } from "@tauri-apps/api/core";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";

import { ConnectionForm } from "./ConnectionForm";
import type { ConnectOptions, SavedKey } from "./connection";
import { ServerBookmarks, type ServerBookmark } from "./ServerBookmarks";

export interface SavedServer {
  id: string;
  name: string;
  host: string;
  port: number;
  username: string;
  authentication:
    | { type: "password"; saved: boolean }
    | { type: "key"; keyId: string; needsPassphrase: boolean; saved: boolean };
}

export type VaultKey = SavedKey & {
  publicKey?: string | null;
  needsPassphrase: boolean | null;
};
interface VaultStatus {
  available: boolean;
  exists: boolean;
  unlocked: boolean;
  profiles: SavedServer[];
  keys: VaultKey[];
}

type Page =
  | { type: "keys" }
  | { type: "home" }
  | { type: "quick"; bookmark?: ServerBookmark }
  | { type: "bookmarks"; editing: ServerBookmark | null | undefined }
  | { type: "edit"; server: SavedServer | null }
  | { type: "credential"; server: SavedServer };

const button =
  "min-h-11 rounded border border-zinc-700 px-3 text-sm text-zinc-200 active:bg-zinc-800";
const primary =
  "min-h-11 rounded bg-amber-600 px-3 text-sm font-medium text-zinc-950 active:bg-amber-500 disabled:opacity-50";
const field =
  "min-w-0 rounded border border-zinc-700 bg-zinc-900 px-3 py-2 text-base text-zinc-100 focus:border-amber-500";
const panel =
  "min-h-0 flex-1 overflow-y-auto bg-zinc-950 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]";
const home: Page = { type: "home" };
const bookmarkList: Page = { type: "bookmarks", editing: undefined };

export function SavedServers({
  disabled,
  takeStartupUnlock,
  onConnect,
  onConnectProfile,
}: {
  disabled: boolean;
  takeStartupUnlock: () => boolean;
  onConnect: (options: ConnectOptions) => Promise<void>;
  onConnectProfile: (
    server: SavedServer,
    secret: string | null,
  ) => Promise<void>;
}) {
  const [vault, setVault] = useState<VaultStatus | null>(null);
  const [page, setPage] = useState<Page>(home);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const operation = useRef(0);
  const invalidate = useCallback(() => {
    ++operation.current;
  }, []);

  useEffect(() => {
    if (!isTauri()) return;
    const request = ++operation.current;
    void invoke<VaultStatus>("server_vault_status")
      .then(async (status) => {
        if (operation.current !== request) return;
        setVault(status);
        if (
          takeStartupUnlock() &&
          status?.exists &&
          status.available &&
          !status.unlocked
        ) {
          setBusy(true);
          try {
            const unlocked = await invoke<VaultStatus>("server_vault_unlock");
            if (operation.current === request) setVault(unlocked);
          } catch {
            // A cancelled startup prompt leaves the explicit Unlock button available.
          } finally {
            if (operation.current === request) setBusy(false);
          }
        }
      })
      .catch((reason) => {
        if (operation.current === request) setError(String(reason));
      });
    const lock = (): void => {
      invalidate();
      setPage(home);
      setBusy(false);
      setError(null);
      setConfirmReset(false);
      setVault((current) =>
        current
          ? { ...current, unlocked: false, profiles: [], keys: [] }
          : current,
      );
    };
    window.addEventListener("shitty:vault-locked", lock);
    return () => {
      invalidate();
      window.removeEventListener("shitty:vault-locked", lock);
    };
  }, [invalidate, takeStartupUnlock]);

  const showHome = useCallback((): void => {
    const request = operation.current;
    setError(null);
    setPage(home);
    void invoke<VaultStatus>("server_vault_status")
      .then((status) => {
        if (operation.current === request) setVault(status);
      })
      .catch((reason) => {
        if (operation.current === request) setError(String(reason));
      });
  }, []);

  useEffect(() => {
    const back = (event: Event): void => {
      if (disabled || busy || page.type === "home") return;
      if (
        (page.type === "bookmarks" && page.editing !== undefined) ||
        (page.type === "quick" && page.bookmark)
      ) {
        setPage(bookmarkList);
      } else {
        showHome();
      }
      event.preventDefault();
    };
    window.addEventListener("shitty:back", back, true);
    return () => window.removeEventListener("shitty:back", back, true);
  }, [busy, disabled, page, showHome]);

  const run = async (
    command: string,
    args?: Record<string, unknown>,
    next: Page = home,
  ): Promise<void> => {
    if (busy || disabled) return;
    const request = ++operation.current;
    setBusy(true);
    setError(null);
    try {
      const status =
        command === "key_store_delete"
          ? await invoke(command, args).then(() =>
              invoke<VaultStatus>("server_vault_status"),
            )
          : await invoke<VaultStatus>(command, args);
      if (operation.current !== request) return;
      setVault(status);
      setPage(next);
      setConfirmReset(false);
    } catch (reason) {
      if (operation.current === request) setError(String(reason));
    } finally {
      if (operation.current === request) setBusy(false);
    }
  };

  const beginAdd = (): void => {
    const editor: Page = { type: "edit", server: null };
    if (vault?.unlocked) setPage(editor);
    else void run("server_vault_unlock", undefined, editor);
  };
  const actionsDisabled = disabled || busy;
  const keysPage: Page = { type: "keys" };
  const keysButton = vault?.available && (
    <button
      type="button"
      className={button}
      disabled={actionsDisabled}
      onClick={() =>
        vault.unlocked
          ? setPage(keysPage)
          : void run("server_vault_unlock", undefined, keysPage)
      }
    >
      Keys
    </button>
  );
  const bookmarksButton = isTauri() && (
    <button
      type="button"
      className={button}
      disabled={actionsDisabled}
      onClick={() => setPage(bookmarkList)}
    >
      Server bookmarks
    </button>
  );

  if (page.type === "bookmarks") {
    return (
      <ServerBookmarks
        disabled={actionsDisabled}
        editing={page.editing}
        onOpen={(bookmark) => setPage({ type: "quick", bookmark })}
        onEdit={(editing) =>
          setPage((current) =>
            current.type === "bookmarks"
              ? { type: "bookmarks", editing }
              : current,
          )
        }
        onClose={showHome}
      />
    );
  }

  if ((!vault?.exists && page.type !== "edit") || page.type === "quick") {
    const bookmark = page.type === "quick" ? page.bookmark : undefined;
    return (
      <>
        {error && (
          <p role="alert" className="px-3 py-1 text-sm text-red-300">
            {error}
          </p>
        )}
        {(vault?.available || bookmarksButton) && (
          <div className="flex shrink-0 items-center gap-2 px-3 py-1">
            {bookmarksButton}
            {keysButton}
            {vault?.available && (
              <button
                type="button"
                className={button}
                disabled={actionsDisabled}
                onClick={beginAdd}
              >
                Add server
              </button>
            )}
            {vault?.available && vault.exists && (
              <button
                type="button"
                className={button}
                disabled={actionsDisabled}
                onClick={showHome}
              >
                Saved servers
              </button>
            )}
          </div>
        )}
        <ConnectionForm
          disabled={actionsDisabled}
          onConnect={onConnect}
          {...(bookmark
            ? {
                defaults: {
                  host: bookmark.host,
                  port: String(bookmark.port),
                  username: bookmark.username,
                  configured: false,
                },
              }
            : {})}
        />
      </>
    );
  }

  return (
    <div className={panel} data-saved-servers>
      {error && (
        <p role="alert" className="mb-2 text-sm text-red-300">
          {error}
        </p>
      )}
      {!vault?.unlocked ? (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">Saved servers</h2>
          {!vault?.available && (
            <p className="text-sm text-zinc-400">
              The server vault requires Android 11 or later and a secure screen
              lock.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={primary}
              disabled={actionsDisabled || !vault?.available}
              onClick={() => void run("server_vault_unlock")}
            >
              {busy ? "Unlocking…" : "Unlock saved servers"}
            </button>
            <button
              type="button"
              className={button}
              disabled={actionsDisabled}
              onClick={() => {
                setError(null);
                setPage({ type: "quick" });
              }}
            >
              Quick connect
            </button>
            {bookmarksButton}
            {keysButton}
          </div>
          {(error || !vault?.available || confirmReset) &&
            (confirmReset ? (
              <div className="space-y-2 border-t border-zinc-800 pt-2">
                <p className="text-sm text-red-300">
                  This deletes saved servers and the private keys stored in this
                  vault.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className={button}
                    disabled={actionsDisabled}
                    onClick={() => void run("server_vault_reset")}
                  >
                    Delete vault
                  </button>
                  <button
                    type="button"
                    className={button}
                    disabled={actionsDisabled}
                    onClick={() => setConfirmReset(false)}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className={button}
                disabled={actionsDisabled}
                onClick={() => setConfirmReset(true)}
              >
                Reset saved servers
              </button>
            ))}
        </section>
      ) : page.type === "keys" ? (
        <KeyManager
          keys={vault.keys}
          disabled={actionsDisabled}
          onClose={showHome}
          onChange={(command, args) => run(command, args, keysPage)}
        />
      ) : page.type === "edit" ? (
        <ServerEditor
          key={page.server?.id ?? "new"}
          server={page.server}
          keys={vault.keys}
          disabled={actionsDisabled}
          onCancel={showHome}
          onSubmit={(request) => run("server_profile_save", { request })}
          onDelete={(id) => run("server_profile_delete", { id })}
          onQuick={() => setPage({ type: "quick" })}
        />
      ) : page.type === "credential" ? (
        <CredentialPrompt
          server={page.server}
          disabled={actionsDisabled}
          onCancel={showHome}
          onConnect={onConnectProfile}
        />
      ) : (
        <>
          <h2 className="mb-2 text-lg font-semibold">Saved servers</h2>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={primary}
              disabled={actionsDisabled}
              onClick={beginAdd}
            >
              Add server
            </button>
            <button
              type="button"
              className={button}
              disabled={actionsDisabled}
              onClick={() => setPage({ type: "quick" })}
            >
              Quick connect
            </button>
            {bookmarksButton}
            {keysButton}
            <button
              type="button"
              className={button}
              disabled={actionsDisabled}
              onClick={() => void run("server_vault_lock")}
            >
              Lock
            </button>
          </div>
          {vault.profiles.length === 0 && (
            <p className="py-3 text-sm text-zinc-400">No saved servers</p>
          )}
          <ul className="divide-y divide-zinc-800">
            {vault.profiles.map((server) => {
              const { authentication } = server;
              const needsSecret =
                !authentication.saved &&
                (authentication.type === "password" ||
                  authentication.needsPassphrase);
              const detailsId = `server-details-${server.id}`;
              return (
                <li key={server.id} className="flex items-center gap-2 py-2">
                  <button
                    type="button"
                    aria-label={`Connect to ${server.name}`}
                    aria-describedby={detailsId}
                    className="min-h-11 min-w-0 flex-1 rounded px-2 text-left active:bg-zinc-800"
                    disabled={actionsDisabled}
                    onClick={() => {
                      if (needsSecret) setPage({ type: "credential", server });
                      else void onConnectProfile(server, null);
                    }}
                  >
                    <span className="block truncate text-sm font-medium">
                      {server.name}
                    </span>
                    <span
                      id={detailsId}
                      className="block truncate text-xs text-zinc-400"
                    >
                      {server.username}@{server.host}
                      {server.port === 22 ? "" : `:${server.port}`} ·{" "}
                      {authentication.type === "key"
                        ? "Private key"
                        : "Password"}
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label={`Edit ${server.name}`}
                    className={button}
                    disabled={actionsDisabled}
                    onClick={() => setPage({ type: "edit", server })}
                  >
                    Edit
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}

function CredentialPrompt({
  server,
  disabled,
  onCancel,
  onConnect,
}: {
  server: SavedServer;
  disabled: boolean;
  onCancel: () => void;
  onConnect: (server: SavedServer, secret: string | null) => Promise<void>;
}) {
  const [secret, setSecret] = useState("");
  const label =
    server.authentication.type === "key" ? "Key passphrase" : "SSH password";
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (disabled || !secret) return;
    void onConnect(server, secret);
    setSecret("");
  };
  return (
    <form className="space-y-3" onSubmit={submit}>
      <h2 className="font-semibold">Connect to {server.name}</h2>
      <label className="grid gap-1 text-sm">
        {label}
        <input
          className={field}
          type="password"
          autoComplete="off"
          value={secret}
          onChange={(event) => setSecret(event.currentTarget.value)}
          required
        />
      </label>
      <div className="flex gap-2">
        <button className={primary} type="submit" disabled={disabled}>
          Connect
        </button>
        <button
          className={button}
          type="button"
          disabled={disabled}
          onClick={onCancel}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

interface SaveProfile {
  id: string | null;
  name: string;
  host: string;
  port: number;
  username: string;
  authentication: {
    type: "password" | "key";
    keyId: string | null;
    secret: string | null;
    remember: boolean;
    keep: boolean;
  };
}

function ServerEditor({
  server,
  keys,
  disabled,
  onCancel,
  onSubmit,
  onDelete,
  onQuick,
}: {
  server: SavedServer | null;
  keys: VaultKey[];
  disabled: boolean;
  onCancel: () => void;
  onSubmit: (request: SaveProfile) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onQuick: () => void;
}) {
  const [name, setName] = useState(server?.name ?? "");
  const [host, setHost] = useState(server?.host ?? "");
  const [port, setPort] = useState(String(server?.port ?? 22));
  const [username, setUsername] = useState(server?.username ?? "");
  const [method, setMethod] = useState(
    server?.authentication.type ?? "password",
  );
  const [keyId, setKeyId] = useState(
    server?.authentication.type === "key" ? server.authentication.keyId : "",
  );
  const [secret, setSecret] = useState("");
  const [remember, setRemember] = useState(false);
  const [forget, setForget] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const selectedKey = keys.find((key) => key.id === keyId);
  const keep = Boolean(
    server?.authentication.saved &&
    !forget &&
    server.authentication.type === method &&
    (server.authentication.type !== "key" ||
      keyId === server.authentication.keyId) &&
    host.trim() === server.host &&
    Number(port) === server.port &&
    username.trim() === server.username &&
    !remember,
  );
  const movingKey = method === "key" && selectedKey?.needsPassphrase === null;
  const showSecret =
    method === "password" || selectedKey?.needsPassphrase !== false;
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (disabled || (method === "key" && !keyId) || (remember && !secret))
      return;
    void onSubmit({
      id: server?.id ?? null,
      name,
      host,
      port: Number(port),
      username,
      authentication: {
        type: method,
        keyId: method === "key" ? keyId : null,
        secret: remember || movingKey ? secret || null : null,
        remember,
        keep,
      },
    });
    setSecret("");
  };
  return (
    <form className="space-y-3" onSubmit={submit}>
      <h2 className="text-lg font-semibold">
        {server ? "Edit server" : "Add server"}
      </h2>
      <fieldset disabled={disabled} className="space-y-3">
        <label className="grid gap-1 text-sm">
          Name
          <input
            className={field}
            value={name}
            onChange={(event) => setName(event.currentTarget.value)}
            required
            maxLength={100}
          />
        </label>
        <div className="grid grid-cols-[minmax(0,1fr)_6rem] gap-2">
          <label className="grid gap-1 text-sm">
            Host
            <input
              className={field}
              value={host}
              onChange={(event) => setHost(event.currentTarget.value)}
              required
              autoCapitalize="none"
              autoCorrect="off"
            />
          </label>
          <label className="grid gap-1 text-sm">
            Port
            <input
              className={field}
              type="number"
              min="1"
              max="65535"
              value={port}
              onChange={(event) => setPort(event.currentTarget.value)}
              required
            />
          </label>
        </div>
        <label className="grid gap-1 text-sm">
          Username
          <input
            className={field}
            value={username}
            onChange={(event) => setUsername(event.currentTarget.value)}
            required
            autoCapitalize="none"
            autoCorrect="off"
          />
        </label>
        <label className="grid gap-1 text-sm">
          Authentication
          <select
            className={field}
            value={method}
            onChange={(event) => {
              setMethod(
                event.currentTarget.value === "key" ? "key" : "password",
              );
              setSecret("");
              setRemember(false);
            }}
          >
            <option value="password">Password</option>
            <option value="key">Saved private key</option>
          </select>
        </label>
        {method === "key" && (
          <label className="grid gap-1 text-sm">
            Private key
            <select
              className={field}
              value={keyId}
              required
              onChange={(event) => {
                setKeyId(event.currentTarget.value);
                setSecret("");
                setRemember(false);
              }}
            >
              <option value="">Choose a saved key</option>
              {keys.map((key) => (
                <option key={key.id} value={key.id}>
                  {key.name}
                  {key.publicKey && " · " + key.publicKey.split(" ", 1)[0]}
                </option>
              ))}
            </select>
          </label>
        )}
        {method === "key" && keys.length === 0 && (
          <button type="button" className={button} onClick={onQuick}>
            Import a key in Quick connect
          </button>
        )}
        {movingKey && (
          <p className="text-sm text-zinc-400">
            Saving this profile moves the selected key into the vault. Enter its
            passphrase if the key is encrypted.
          </p>
        )}
        {showSecret && (
          <>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={remember}
                onChange={(event) => setRemember(event.currentTarget.checked)}
              />
              {method === "password"
                ? "Save password on this device"
                : "Remember passphrase on this device"}
            </label>
            {(remember || movingKey) && (
              <label className="grid gap-1 text-sm">
                {method === "password" ? "SSH password" : "Key passphrase"}
                <input
                  className={field}
                  type="password"
                  autoComplete="off"
                  required={remember}
                  value={secret}
                  onChange={(event) => setSecret(event.currentTarget.value)}
                />
              </label>
            )}
          </>
        )}
        {keep && (
          <p className="text-sm text-zinc-400">
            Credential saved.{" "}
            <button
              type="button"
              className="underline"
              onClick={() => setForget(true)}
            >
              Forget credential
            </button>
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <button className={primary} type="submit">
            Save server
          </button>
          <button className={button} type="button" onClick={onCancel}>
            Cancel
          </button>
          {server && (
            <button
              className={button}
              type="button"
              onClick={() => {
                if (confirmDelete) void onDelete(server.id);
                else setConfirmDelete(true);
              }}
            >
              {confirmDelete ? "Confirm delete" : "Delete server"}
            </button>
          )}
        </div>
      </fieldset>
    </form>
  );
}

const keyAlgorithms = [
  {
    id: "ssh-ed25519",
    label: "Ed25519",
    hint: "Compact and widely supported. Classical signature.",
  },
  {
    id: "ecdsa-sha2-nistp384",
    label: "ECDSA P-384",
    hint: "Classical NIST curve. Requires ECDSA support on the server.",
  },
  {
    id: "ssh-mldsa44-ed25519",
    label: "ML-DSA-44 + Ed25519",
    hint: "Experimental post-quantum composite. Requires ssh-mldsa44-ed25519 on the server.",
  },
  {
    id: "ssh-mldsa87-p384",
    label: "ML-DSA-87 + P-384",
    hint: "Experimental post-quantum composite. Requires ssh-mldsa87-p384 on the server.",
  },
] as const;

function KeyManager({
  keys,
  disabled,
  onChange,
  onClose,
}: {
  keys: VaultKey[];
  disabled: boolean;
  onChange: (command: string, args: Record<string, string>) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [algorithm, setAlgorithm] = useState<(typeof keyAlgorithms)[number]>(
    keyAlgorithms[0],
  );
  const [removing, setRemoving] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const duplicate = keys.some(
    (k) =>
      k.id !== editing && k.name.toLowerCase() === name.trim().toLowerCase(),
  );
  return (
    <fieldset disabled={disabled} className="min-w-0 space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">SSH keys</h2>
        <button className={button} onClick={onClose}>
          Done
        </button>
      </div>
      <p className="text-sm text-zinc-300">
        Keys stay on this device. Losing this installation or its vault means
        losing access. Keep another way into your server.
      </p>
      <form
        className="grid gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (!name.trim() || duplicate) return;
          void onChange(
            editing ? "key_rename" : "key_generate",
            editing ? { id: editing, name } : { name, algorithm: algorithm.id },
          );
          setEditing(null);
          setName("");
        }}
      >
        <input
          aria-label="Key name"
          className={field}
          placeholder="Key name"
          maxLength={100}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        {!editing && (
          <>
            <label className="grid gap-1 text-sm">
              Key algorithm
              <select
                className={field}
                value={algorithm.id}
                aria-describedby="algorithm-hint"
                onChange={(event) => {
                  const choice = keyAlgorithms.find(
                    (k) => k.id === event.target.value,
                  );
                  if (choice) setAlgorithm(choice);
                }}
              >
                {keyAlgorithms.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.label}
                  </option>
                ))}
              </select>
            </label>
            <p id="algorithm-hint" className="text-xs text-zinc-400">
              {algorithm.hint}
            </p>
          </>
        )}
        {duplicate && <span role="alert">Choose a unique key name.</span>}
        <button
          type="submit"
          className={primary}
          disabled={duplicate || !name.trim()}
        >
          {editing ? "Save name" : `Generate ${algorithm.label} key`}
        </button>
        {editing && (
          <button
            type="button"
            className={button}
            onClick={() => {
              setName("");
              setEditing(null);
            }}
          >
            Cancel
          </button>
        )}
      </form>
      <p role="status">{note}</p>
      {keys.map((key) => (
        <article
          key={key.id}
          className="space-y-2 border-t border-zinc-700 pt-3"
        >
          <h3 className="font-medium break-all">{key.name}</h3>
          <p className="font-mono text-xs break-all text-zinc-400">
            {key.fingerprint}
          </p>
          {key.publicKey ? (
            <code className="block rounded bg-zinc-900 p-2 text-xs break-all select-text">
              {key.publicKey}
            </code>
          ) : (
            <p className="text-xs">
              Public line unavailable for this older import.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {key.publicKey && (
              <>
                <button
                  className={button}
                  onClick={() =>
                    void copyTextToClipboard(key.publicKey!).then(
                      () => setNote("Public key copied."),
                      () => setNote("Copy unavailable. Select the key text."),
                    )
                  }
                >
                  Copy public key
                </button>
                <button
                  className={button}
                  onClick={() =>
                    void invoke("key_share", { id: key.id }).catch(() =>
                      setNote("Sharing unavailable."),
                    )
                  }
                >
                  Share
                </button>
              </>
            )}
            {key.needsPassphrase !== null && (
              <button
                className={button}
                onClick={() => {
                  setName(key.name);
                  setEditing(key.id);
                }}
              >
                Rename
              </button>
            )}
            {removing === key.id ? (
              <>
                <p>
                  Deleting a local key does not revoke it on remote servers.
                </p>
                <button
                  className={button}
                  onClick={() => {
                    void onChange("key_store_delete", { id: key.id });
                    setRemoving(null);
                    setEditing(null);
                    setName("");
                  }}
                >
                  Confirm delete
                </button>
                <button className={button} onClick={() => setRemoving(null)}>
                  Cancel
                </button>
              </>
            ) : (
              <button className={button} onClick={() => setRemoving(key.id)}>
                Delete
              </button>
            )}
          </div>
        </article>
      ))}
    </fieldset>
  );
}
