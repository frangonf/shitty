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
  eInk: {
    localStorageKey: "shitty:renderer:eInk",
  },
  eInkPreview: {
    queryParam: "eInkPreview",
    localStorageKey: "shitty:renderer:eInkPreview",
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
