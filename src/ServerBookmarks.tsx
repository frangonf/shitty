import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState, type FormEvent } from "react";

export interface ServerBookmark {
  id: string;
  name: string;
  host: string;
  port: number;
  username: string;
}

type BookmarkChange =
  { type: "save"; bookmark: ServerBookmark } | { type: "delete"; id: string };
const button =
  "min-h-11 rounded border border-zinc-700 px-3 text-sm text-zinc-200 active:bg-zinc-800";
const primary =
  "min-h-11 rounded bg-amber-600 px-3 text-sm font-medium text-zinc-950 active:bg-amber-500";
const field =
  "min-w-0 rounded border border-zinc-700 bg-zinc-900 px-3 py-2 text-base text-zinc-100 focus:border-amber-500";

export function ServerBookmarks({
  disabled,
  editing,
  onOpen,
  onEdit,
  onClose,
}: {
  disabled: boolean;
  editing: ServerBookmark | null | undefined;
  onOpen: (bookmark: ServerBookmark) => void;
  onEdit: (bookmark?: ServerBookmark | null) => void;
  onClose: () => void;
}) {
  const [bookmarks, setBookmarks] = useState<ServerBookmark[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const actionsDisabled = disabled || busy;

  useEffect(() => {
    let active = true;
    void invoke<ServerBookmark[]>("server_bookmarks")
      .then((loaded) => {
        if (active) setBookmarks(loaded);
      })
      .catch((reason) => {
        if (active) setError(String(reason));
      });
    return () => {
      active = false;
    };
  }, []);

  function edit(bookmark?: ServerBookmark | null) {
    setError(null);
    onEdit(bookmark);
  }

  async function write(change: BookmarkChange) {
    if (actionsDisabled) return;
    setBusy(true);
    setError(null);
    try {
      const saved = await invoke<ServerBookmark[]>("server_bookmarks_update", {
        change,
      });
      setBookmarks(saved);
      onEdit();
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = (key: string): string => {
      const value = data.get(key);
      return typeof value === "string" ? value : "";
    };
    void write({
      type: "save",
      bookmark: {
        id: editing?.id ?? crypto.randomUUID(),
        name: text("name"),
        host: text("host"),
        port: Number(text("port")),
        username: text("username"),
      },
    });
  }

  return (
    <section
      className="min-h-0 flex-1 space-y-3 overflow-y-auto bg-zinc-950 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
      data-saved-servers
    >
      <h2 className="text-lg font-semibold">
        {editing === undefined
          ? "Server bookmarks"
          : editing
            ? "Edit bookmark"
            : "Add bookmark"}
      </h2>
      {error && (
        <p role="alert" className="text-sm text-red-300">
          {error}
        </p>
      )}
      {editing === undefined ? (
        <>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={primary}
              disabled={actionsDisabled || !bookmarks}
              onClick={() => edit(null)}
            >
              Add bookmark
            </button>
            <button
              type="button"
              className={button}
              disabled={actionsDisabled}
              onClick={onClose}
            >
              Back
            </button>
          </div>
          {bookmarks?.length === 0 && (
            <p className="text-sm text-zinc-400">No server bookmarks</p>
          )}
          <ul className="divide-y divide-zinc-800">
            {bookmarks?.map((bookmark) => (
              <li key={bookmark.id} className="flex items-center gap-2 py-2">
                <button
                  type="button"
                  aria-label={`Open ${bookmark.name}`}
                  className="min-h-11 min-w-0 flex-1 rounded px-2 text-left active:bg-zinc-800"
                  disabled={actionsDisabled}
                  onClick={() => onOpen(bookmark)}
                >
                  <span className="block truncate text-sm font-medium">
                    {bookmark.name}
                  </span>
                  <span className="block truncate text-xs text-zinc-400">
                    {bookmark.username}@{bookmark.host}
                    {bookmark.port === 22 ? "" : `:${bookmark.port}`}
                  </span>
                </button>
                <button
                  type="button"
                  className={button}
                  aria-label={`Edit ${bookmark.name}`}
                  disabled={actionsDisabled}
                  onClick={() => edit(bookmark)}
                >
                  Edit
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <form key={editing?.id ?? "new"} onSubmit={save} autoComplete="off">
          <fieldset
            disabled={actionsDisabled || !bookmarks}
            className="grid gap-2"
          >
            <label className="grid gap-1 text-sm">
              Name
              <input
                name="name"
                className={field}
                defaultValue={editing?.name}
                required
                maxLength={100}
              />
            </label>
            <label className="grid gap-1 text-sm">
              Host
              <input
                name="host"
                className={field}
                defaultValue={editing?.host}
                required
                maxLength={1024}
                autoCapitalize="none"
                autoCorrect="off"
              />
            </label>
            <label className="grid gap-1 text-sm">
              Port
              <input
                name="port"
                className={field}
                defaultValue={editing?.port ?? 22}
                type="number"
                inputMode="numeric"
                min={1}
                max={65535}
                required
              />
            </label>
            <label className="grid gap-1 text-sm">
              Username
              <input
                name="username"
                className={field}
                defaultValue={editing?.username}
                required
                maxLength={256}
                autoCapitalize="none"
                autoCorrect="off"
              />
            </label>
            <div className="flex flex-wrap gap-2">
              <button type="submit" className={primary}>
                Save bookmark
              </button>
              <button type="button" className={button} onClick={() => edit()}>
                Cancel
              </button>
              {editing && bookmarks && (
                <button
                  type="button"
                  className={button}
                  onClick={() => void write({ type: "delete", id: editing.id })}
                >
                  Delete bookmark
                </button>
              )}
            </div>
          </fieldset>
        </form>
      )}
    </section>
  );
}
