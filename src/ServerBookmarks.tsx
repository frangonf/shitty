import { useState, type FormEvent } from "react";

export interface ServerBookmark {
  id: string;
  name: string;
  host: string;
  port: number;
  username: string;
}

const storageKey = "shitty:ssh:bookmarks";
const button =
  "min-h-11 rounded border border-zinc-700 px-3 text-sm text-zinc-200 active:bg-zinc-800";
const primary =
  "min-h-11 rounded bg-amber-600 px-3 text-sm font-medium text-zinc-950 active:bg-amber-500";
const field =
  "min-w-0 rounded border border-zinc-700 bg-zinc-900 px-3 py-2 text-base text-zinc-100 focus:border-amber-500";
const encoder = new TextEncoder();

function readText(value: unknown, maxBytes: number): string {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text || encoder.encode(text).length > maxBytes || /\p{Cc}/u.test(text)) {
    throw new Error("Invalid bookmark text.");
  }
  return text;
}

function readBookmark(value: unknown): ServerBookmark {
  if (typeof value !== "object" || value === null) {
    throw new Error("Invalid bookmark.");
  }
  const { id, name, host, port, username } = value as Partial<ServerBookmark>;
  if (
    typeof port !== "number" ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535
  ) {
    throw new Error("Invalid bookmark port.");
  }
  return {
    id: readText(id, 36),
    name: readText(name, 100),
    host: readText(host, 1024),
    port,
    username: readText(username, 256),
  };
}

function loadBookmarks(): ServerBookmark[] | null {
  try {
    const stored: unknown = JSON.parse(
      window.localStorage.getItem(storageKey) ?? "[]",
    );
    return Array.isArray(stored) ? stored.map(readBookmark) : null;
  } catch {
    return null;
  }
}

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
  const [bookmarks, setBookmarks] = useState(loadBookmarks);
  const [error, setError] = useState<string | null>(null);

  function edit(bookmark?: ServerBookmark | null) {
    setError(null);
    onEdit(bookmark);
  }

  function write(next: ServerBookmark[]) {
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(next));
      setBookmarks(next);
      edit();
    } catch {
      setError("Could not save changes to server bookmarks.");
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || !bookmarks) return;
    const data = new FormData(event.currentTarget);
    let bookmark: ServerBookmark;
    try {
      bookmark = readBookmark({
        id: editing?.id ?? crypto.randomUUID(),
        name: data.get("name"),
        host: data.get("host"),
        port: Number(data.get("port")),
        username: data.get("username"),
      });
    } catch {
      setError("Enter a valid name, host, port, and username.");
      return;
    }
    write(
      editing
        ? bookmarks.map((item) => (item.id === bookmark.id ? bookmark : item))
        : [...bookmarks, bookmark],
    );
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
      {(bookmarks === null || error) && (
        <p role="alert" className="text-sm text-red-300">
          {bookmarks === null ? "Could not load server bookmarks." : error}
        </p>
      )}
      {editing === undefined ? (
        <>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={primary}
              disabled={disabled || !bookmarks}
              onClick={() => edit(null)}
            >
              Add bookmark
            </button>
            <button
              type="button"
              className={button}
              disabled={disabled}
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
                  disabled={disabled}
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
                  disabled={disabled}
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
          <fieldset disabled={disabled || !bookmarks} className="grid gap-2">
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
                  onClick={() =>
                    write(bookmarks.filter((item) => item.id !== editing.id))
                  }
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
