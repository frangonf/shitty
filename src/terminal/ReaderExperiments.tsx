import { useState } from "react";
import {
  MAX_PLUGIN_LENGTH,
  MAX_RESULT_PLUGINS,
  parseResultPlugin,
  type ResultPlugin,
} from "@shittyui/core";
import {
  useExperiment,
  useResultPlugins,
  setExperiment,
  sample,
  addResultPlugin,
  removeResultPlugin,
  type Experiment,
} from "./readerPreferences";

function Toggle({ name, label }: { name: Experiment; label: string }) {
  const enabled = useExperiment(name);
  return (
    <label className="flex min-h-11 items-center justify-between gap-2">
      {label}
      <input
        type="checkbox"
        className="size-5"
        checked={enabled}
        onChange={(event) => {
          setExperiment(name, event.target.checked);
        }}
      />
    </label>
  );
}

function PluginEditor({ plugins }: { plugins: readonly ResultPlugin[] }) {
  const [source, setSource] = useState("");
  const [message, setMessage] = useState("");
  const full = plugins.length >= MAX_RESULT_PLUGINS;
  function load() {
    try {
      const plugin = parseResultPlugin(source);
      addResultPlugin(plugin);
      setSource("");
      setMessage("Added " + plugin.name + ".");
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Could not read the view.",
      );
    }
  }
  return (
    <div className="grid min-w-0 gap-2">
      <p className="text-xs text-zinc-400">
        Choose a view in Result actions. Sizes reads tab-separated size and
        path. Only complete text is used.
      </p>
      {plugins.map((plugin) => (
        <div
          key={plugin.id}
          className="flex min-w-0 items-center justify-between gap-2"
        >
          <span className="min-w-0 wrap-anywhere">
            {plugin.name} · {plugin.id}
          </span>
          {plugin !== sample && (
            <button
              type="button"
              className="min-h-11 shrink-0 px-2 text-amber-400"
              onClick={() => {
                removeResultPlugin(plugin);
                setMessage("Removed " + plugin.name + ".");
              }}
            >
              Remove
            </button>
          )}
        </div>
      ))}
      {!full ? (
        <>
          <label className="grid min-w-0 gap-1">
            Custom result view
            <textarea
              maxLength={MAX_PLUGIN_LENGTH}
              rows={5}
              value={source}
              placeholder="Paste a JSON view definition"
              spellCheck={false}
              autoCapitalize="none"
              autoCorrect="off"
              className="min-w-0 rounded border border-zinc-700 bg-zinc-950 p-2 font-mono text-xs"
              onChange={(event) => setSource(event.target.value)}
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="min-h-11 rounded border border-zinc-700 px-3"
              onClick={() =>
                setSource(
                  JSON.stringify(
                    {
                      ...sample,
                      id: "paths",
                      name: "Paths · table",
                      view: "table",
                    },
                    null,
                    2,
                  ),
                )
              }
            >
              Use template
            </button>
            <button
              type="button"
              className="min-h-11 rounded border border-zinc-700 px-3 disabled:opacity-50"
              onClick={load}
              disabled={!source.trim()}
            >
              Add view
            </button>
          </div>
        </>
      ) : (
        <p>Remove a view to add another.</p>
      )}
      {message && (
        <p role="status" className="text-xs wrap-anywhere">
          {message}
        </p>
      )}
    </div>
  );
}

export function ReaderExperiments() {
  const plugins = useResultPlugins();
  return (
    <details className="max-h-[45dvh] overflow-y-auto border-t border-zinc-800 px-2 text-sm text-zinc-200">
      <summary className="cursor-pointer py-3 font-medium">
        Reader experiments
      </summary>
      <p className="text-xs text-zinc-400">
        Changes last until the app reloads. No commands run.
      </p>
      <Toggle name="pagedResults" label="Paged reading" />
      <p className="text-xs text-zinc-400">
        Choose Read pages in Result actions for high-contrast pages without
        animated scrolling.
      </p>
      <Toggle name="resultViews" label="Custom result views" />
      {plugins && <PluginEditor plugins={plugins} />}
    </details>
  );
}
