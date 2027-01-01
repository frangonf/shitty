/**
 * Renderer feature flags (huevish pattern, `shitty:renderer:*` namespace).
 *
 * Experiments that change rendering behavior go through named flags with
 * one source of truth, never ad-hoc query-param reads scattered in
 * components. Query param wins over localStorage; legacy aliases keep old
 * bookmarks working.
 */

export interface FlagDef {
  queryParam?: string;
  localStorageKey: string;
  legacyAliases?: readonly string[];
}

export const RENDERER_FLAGS = {
  disableImages: {
    localStorageKey: "shitty:renderer:disableImages",
  },
  debugPaint: {
    queryParam: "debugPaint",
    localStorageKey: "shitty:renderer:debugPaint",
  },
  showFps: {
    queryParam: "showFps",
    localStorageKey: "shitty:renderer:showFps",
  },
  legacyCursorlessGrid: {
    queryParam: "legacyCursorlessGrid",
    localStorageKey: "shitty:renderer:legacyCursorlessGrid",
  },
  legacyLiveLayout: {
    queryParam: "legacyLiveLayout",
    localStorageKey: "shitty:renderer:legacyLiveLayout",
  },
  eInkPreview: {
    queryParam: "eInkPreview",
    localStorageKey: "shitty:renderer:eInkPreview",
  },
  resultViews: {
    localStorageKey: "shitty:renderer:resultViews",
  },
  pagedResults: {
    localStorageKey: "shitty:renderer:pagedResults",
  },
  booxFastScroll: {
    localStorageKey: "shitty:renderer:booxFastScroll",
  },
  booxRegionalRefresh: {
    localStorageKey: "shitty:renderer:booxRegionalRefresh",
  },
  booxCleanRefresh: {
    localStorageKey: "shitty:renderer:booxCleanRefresh",
  },
} as const satisfies Record<string, FlagDef>;

export type RendererFlagName = keyof typeof RENDERER_FLAGS;

function flagEnabled(def: FlagDef): boolean {
  const params = new URLSearchParams(window.location.search);
  if (def.queryParam && params.get(def.queryParam) === "1") {
    return true;
  }
  for (const alias of def.legacyAliases ?? []) {
    if (params.get(alias) === "1") {
      return true;
    }
  }
  try {
    return window.localStorage.getItem(def.localStorageKey) === "1";
  } catch {
    // Private browsing modes can throw on localStorage access.
    return false;
  }
}

export function getRendererFlag(name: RendererFlagName): boolean {
  return flagEnabled(RENDERER_FLAGS[name]);
}

// Build-time opt-in shared with the Rust SSH launcher. A URL or a saved
// default view must never change which shell a remote connection starts.
export const SHITTY_UI_PREVIEW = import.meta.env.VITE_SHITTYUI_PREVIEW === "1";
