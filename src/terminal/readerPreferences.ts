import { useState, useSyncExternalStore } from "react";
import { MAX_RESULT_PLUGINS, type ResultPlugin } from "@shittyui/core";
import { getRendererFlag } from "./rendererFlags";

export const sample: ResultPlugin = {
  version: 1,
  id: "sizes",
  name: "Sizes · bars",
  input: "tsv",
  view: "bars",
  columns: [
    { key: 1, label: "Path" },
    { key: 0, label: "KiB" },
  ],
};

export type Experiment = "resultViews" | "pagedResults";
const overrides = new Map<Experiment, boolean>();
let catalog: readonly ResultPlugin[] = [sample];
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function changed() {
  for (const listener of listeners) listener();
}

/** Overrides and user definitions last for this WebView only. */
export function useExperiment(name: Experiment) {
  const [initial] = useState(() => getRendererFlag(name));
  return useSyncExternalStore(subscribe, () => overrides.get(name) ?? initial);
}

export function useResultPlugins() {
  const enabled = useExperiment("resultViews");
  const plugins = useSyncExternalStore(subscribe, () => catalog);
  return enabled ? plugins : undefined;
}

export function setExperiment(name: Experiment, enabled: boolean) {
  overrides.set(name, enabled);
  changed();
}
export function addResultPlugin(plugin: ResultPlugin) {
  if (catalog.some((p) => p.id === plugin.id))
    throw new Error("Choose an unused id.");
  if (catalog.length >= MAX_RESULT_PLUGINS)
    throw new Error("Remove a view to add another.");
  catalog = [...catalog, plugin];
  changed();
}
export function removeResultPlugin(plugin: ResultPlugin) {
  catalog = catalog.filter((p) => p !== plugin);
  changed();
}
