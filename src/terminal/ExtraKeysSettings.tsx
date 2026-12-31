import { isShortcut, shortcutGroups, type Shortcut } from "./shortcuts";

interface ExtraKeysSettingsProps {
  keys: Shortcut[];
  onChange: (keys: Shortcut[]) => void;
}

export function ExtraKeysSettings({ keys, onChange }: ExtraKeysSettingsProps) {
  const move = (index: number, direction: -1 | 1) => {
    const reordered = keys.slice();
    const [key] = reordered.splice(index, 1);
    if (!key) return;
    reordered.splice(index + direction, 0, key);
    onChange(reordered);
  };
  const button =
    "min-h-11 min-w-11 rounded border border-zinc-700 px-2 active:bg-zinc-800 disabled:opacity-40";

  return (
    <details className="border-t border-zinc-800 py-2 text-sm">
      <summary className="min-h-11 py-3">Extra keys · {keys.length}</summary>
      <p className="mb-2 text-xs text-zinc-400">
        Keys appear after Tab in the order shown.
      </p>
      <ol aria-label="Extra key order" className="space-y-1">
        {keys.map((name, index) => (
          <li key={name} className="flex items-center gap-1">
            <span className="mr-auto font-mono">{name}</span>
            <button
              type="button"
              className={button}
              disabled={index === 0}
              aria-label={`Move ${name} up`}
              onClick={() => move(index, -1)}
            >
              ↑
            </button>
            <button
              type="button"
              className={button}
              disabled={index === keys.length - 1}
              aria-label={`Move ${name} down`}
              onClick={() => move(index, 1)}
            >
              ↓
            </button>
            <button
              type="button"
              className={button}
              aria-label={`Remove ${name}`}
              onClick={() => onChange(keys.filter((other) => other !== name))}
            >
              Remove
            </button>
          </li>
        ))}
      </ol>
      <div className="mt-2 flex flex-wrap gap-2">
        <select
          aria-label="Add extra key"
          className="min-h-11 min-w-0 flex-1 rounded border border-zinc-700 bg-zinc-950 px-2"
          value=""
          onChange={(event) => {
            const name = event.currentTarget.value;
            if (isShortcut(name) && !keys.includes(name))
              onChange([...keys, name]);
          }}
        >
          <option value="" disabled>
            Add extra key…
          </option>
          {Object.entries(shortcutGroups).map(([label, names]) => (
            <optgroup key={label} label={label}>
              {names.map((name) => (
                <option key={name} disabled={keys.some((key) => key === name)}>
                  {name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <button
          type="button"
          className={button}
          disabled={keys.length === 0}
          onClick={() => onChange([])}
        >
          Reset extra keys
        </button>
      </div>
    </details>
  );
}
