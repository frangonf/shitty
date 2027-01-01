import { act } from "react";
import { createRoot } from "react-dom/client";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import App from "./App";
import * as snapshots from "./terminal/snapshot";
import * as liveVt from "./terminal/liveVtModel";
import type { ServerBookmark } from "./ServerBookmarks";
import type { SessionEvent } from "./sessionState";
import type { GridDimensions } from "./connection";

const flags = vi.hoisted(() => ({ preview: true }));
vi.mock("./terminal/rendererFlags", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./terminal/rendererFlags")>()),
  get SHITTY_UI_PREVIEW() {
    return flags.preview;
  },
}));

vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {},
  invoke: vi.fn(),
  isTauri: vi.fn(() => true),
}));
vi.mock("./terminal/TerminalView", () => ({
  TerminalView: ({
    htmlGrid,
    onGridSize,
    images,
    onScroll,
    onMouse,
  }: {
    htmlGrid?: object;
    onGridSize: (css: GridDimensions, pixels: GridDimensions) => void;
    images?: ReadonlyMap<string, HTMLCanvasElement>;
    onScroll: (rows: number) => void;
    onMouse: (input: { action: string; button: string }) => void;
  }) => (
    <>
      {htmlGrid ? <div data-html-screen /> : null}
      <i
        data-resize
        onClick={() =>
          onGridSize(
            { rows: 20, cols: 40, cellWidth: 9, cellHeight: 20 },
            { rows: 20, cols: 40, cellWidth: 18, cellHeight: 40 },
          )
        }
      />
      {images?.size ? <div data-pixels={images.size} /> : null}
      <i data-scroll onClick={() => onScroll(2)} />
      <i
        data-wheel
        onClick={() => onMouse({ action: "press", button: "five" })}
      />
      <i
        data-press
        onClick={() => onMouse({ action: "press", button: "left" })}
      />
    </>
  ),
}));
vi.mock("./terminal/ConversationFeed", () => ({
  ConversationFeed: () => null,
}));

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const settings = () =>
  host.querySelector<HTMLButtonElement>('[aria-label="Settings"]')!;
const keyRow = () => host.querySelector('[role="toolbar"]');
const preference = () =>
  host.querySelector<HTMLSelectElement>('select[aria-label="Key row"]')!;

beforeEach(async () => {
  vi.stubGlobal("innerWidth", 400);
  vi.stubGlobal("innerHeight", 800);
  // jsdom reports a light system theme. Start each test without a preference.
  vi.stubGlobal("matchMedia", undefined);
  window.localStorage.clear();
  vi.mocked(invoke).mockReset();
  vi.mocked(isTauri).mockReturnValue(true);
  vi.mocked(invoke).mockImplementation((command, args) => {
    if (
      command === "session_connect" ||
      command === "session_connect_profile"
    ) {
      (
        args as { events: { onmessage: (event: SessionEvent) => void } }
      ).events.onmessage({ type: "status", status: "connected" });
      return Promise.resolve(1);
    }
    if (command === "key_store_list") {
      return Promise.resolve({ available: false, keys: [] });
    }
    if (command === "session_ui_snapshot") {
      return Promise.resolve({
        version: 2,
        revision: 0,
        integration: "pending",
        items: [],
      });
    }
    if (command === "demo_snapshot") {
      return Promise.reject(new Error("Browser demo"));
    }
    return Promise.resolve();
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(() => Promise.resolve(root.render(<App />)));
});

afterEach(() => {
  flags.preview = true;
  act(() => root.unmount());
  host.remove();
  window.localStorage.clear();
  delete window.__SHITTY_IME_VISIBLE__;
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function changePreference(value: string) {
  act(() => {
    preference().value = value;
    preference().dispatchEvent(new Event("change", { bubbles: true }));
  });
}

function closeSettings() {
  act(() => host.querySelector<HTMLButtonElement>("section button")?.click());
}

const appearance = () =>
  host.querySelector<HTMLSelectElement>('select[aria-label="Appearance"]')!;

function changeAppearance(value: string) {
  appearance().value = value;
  appearance().dispatchEvent(new Event("change", { bubbles: true }));
}

function mockSystemTheme(light: boolean) {
  const media = Object.assign(new EventTarget(), { matches: light });
  vi.stubGlobal("matchMedia", () => media);
  return (light: boolean) => {
    media.matches = light;
    act(() => {
      media.dispatchEvent(new Event("change"));
    });
  };
}

const documentUsesEInk = () =>
  document.documentElement.hasAttribute("data-eink");

const documentUsesLight = () =>
  document.documentElement.hasAttribute("data-light");

function mockDisplayRefresh(available: boolean) {
  const fallback = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((command, args, options) =>
    command === "display_refresh_available"
      ? Promise.resolve(available)
      : fallback(command, args, options),
  );
}

function mockImageSupport() {
  vi.stubGlobal("CanvasRenderingContext2D", class {});
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage: vi.fn(),
    createImageData: () => ({ data: new Uint8ClampedArray(4) }),
    putImageData: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
}

async function restartApp() {
  act(() => root.render(null));
  await act(() => Promise.resolve(root.render(<App />)));
}

async function connect() {
  await act(() => {
    host
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    return Promise.resolve();
  });
  expect(host.querySelector("form")).toBeNull();
}

it("uses the measured device pixels for the initial PTY and subsequent resizes", async () => {
  const resize = () =>
    act(() =>
      Promise.resolve(
        host.querySelector<HTMLElement>("[data-resize]")!.click(),
      ),
    );
  const grid = { rows: 20, cols: 40, cellWidth: 18, cellHeight: 40 };
  await resize();
  await connect();
  const initial = vi
    .mocked(invoke)
    .mock.calls.find(([name]) => name === "session_connect");
  expect(initial?.[1]).toMatchObject({ options: grid });
  await resize();
  expect(invoke).toHaveBeenCalledWith("session_resize", {
    sessionId: 1,
    ...grid,
  });
});

it("negotiates SSH images on connect, revokes for E-ink and remembers explicit opt-out", async () => {
  mockImageSupport();
  mockDisplayRefresh(true);
  await restartApp();
  await connect();
  expect(
    vi
      .mocked(invoke)
      .mock.calls.find(([cmd]) => cmd === "session_connect")?.[1],
  ).toMatchObject({ options: { graphics: true } });
  act(() => settings().click());
  const toggle = () =>
    host.querySelector<HTMLInputElement>('[aria-label="SSH terminal images"]')!;
  expect(toggle().checked).toBe(true);
  await act(() => Promise.resolve(changeAppearance("eink")));
  expect(toggle().disabled).toBe(true);
  expect(toggle().checked).toBe(false);
  expect(invoke).toHaveBeenCalledWith("session_graphics", {
    sessionId: 1,
    enabled: false,
  });
  await act(() => Promise.resolve(changeAppearance("dark")));
  expect(invoke).toHaveBeenCalledWith("session_graphics", {
    sessionId: 1,
    enabled: true,
  });
  await act(() => Promise.resolve(toggle().click()));
  expect(localStorage.getItem("shitty:renderer:disableImages")).toBe("1");
  await restartApp();
  await connect();
  expect(
    vi
      .mocked(invoke)
      .mock.calls.filter(([cmd]) => cmd === "session_connect")
      .at(-1)?.[1],
  ).toMatchObject({ options: { graphics: false } });
});

it("keeps the image preference when one image read fails", async () => {
  mockImageSupport();
  vi.useFakeTimers();
  vi.spyOn(snapshots, "decodeSnapshot").mockReturnValue(
    Object.assign(snapshots.demoSnapshot(), {
      images: [{ id: 7, generation: "1", width: 1, height: 1 }],
      cellWidth: 8,
      cellHeight: 16,
    }),
  );
  const fallback = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((command, args, options) =>
    command === "session_image"
      ? Promise.reject(new Error("synthetic read failure"))
      : fallback(command, args, options),
  );
  await restartApp();
  await connect();
  await act(() => vi.advanceTimersByTimeAsync(48));
  expect(host.textContent).toContain("disabled after a read error");
  expect(invoke).toHaveBeenCalledWith("session_graphics", {
    sessionId: 1,
    enabled: false,
  });
  expect(localStorage.getItem("shitty:renderer:disableImages")).toBe("0");
  vi.useRealTimers();
  act(() => settings().click());
  const toggle = host.querySelector<HTMLInputElement>(
    '[aria-label="SSH terminal images"]',
  )!;
  expect(toggle.checked).toBe(false);
  await act(() => Promise.resolve(toggle.click()));
  expect(invoke).toHaveBeenCalledWith("session_graphics", {
    sessionId: 1,
    enabled: true,
  });
});

it("temporarily shows the rigid grid for graphics and returns to the selected ShittyUI view after deletion", async () => {
  mockImageSupport();
  localStorage.setItem("shitty:default-view", "blocks");
  vi.useFakeTimers();
  const graphics = Object.assign(snapshots.demoSnapshot(), {
    images: [{ id: 7, generation: "9007199254740993", width: 1, height: 1 }],
    cellWidth: 8,
    cellHeight: 16,
  });
  const decoded = vi
    .spyOn(snapshots, "decodeSnapshot")
    .mockReturnValue(graphics);
  const fallback = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((command, args, options) =>
    command === "session_image"
      ? Promise.resolve(new ArrayBuffer(4))
      : fallback(command, args, options),
  );
  await restartApp();
  await connect();
  const { events } = vi
    .mocked(invoke)
    .mock.calls.find(([cmd]) => cmd === "session_connect")![1] as {
    events: { onmessage: (event: SessionEvent) => void };
  };
  act(() => events.onmessage({ type: "shittyUiAvailable", available: false }));
  await act(() => vi.advanceTimersByTimeAsync(48));
  expect(host.querySelector("[data-pixels]")).not.toBeNull();
  expect(host.querySelector("[data-html-screen]")).toBeNull();
  decoded.mockReturnValue(snapshots.demoSnapshot());
  act(() => events.onmessage({ type: "frameReady" }));
  await act(() => vi.advanceTimersByTimeAsync(48));
  expect(host.querySelector("[data-pixels]")).toBeNull();
  expect(host.querySelector("[data-html-screen]")).not.toBeNull();
});

it("minimizes live sessions from the header and the session list", async () => {
  let events: { onmessage: (event: SessionEvent) => void } | undefined;
  const fallback = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((command, args, options) => {
    if (command === "session_connect") {
      events = (args as { events: NonNullable<typeof events> }).events;
      return Promise.resolve(1);
    }
    return fallback(command, args, options);
  });
  const minimize = () =>
    host.querySelector<HTMLButtonElement>('header [aria-label="Minimize app"]');
  expect(minimize()).toBeNull();
  await connect();
  expect(minimize()).toBeNull();
  act(() => events?.onmessage({ type: "status", status: "connected" }));
  expect(minimize()).not.toBeNull();
  expect(minimize()?.querySelector("img")).toBeDefined();
  await act(() => Promise.resolve(minimize()?.click()));
  expect(invoke).toHaveBeenCalledWith("session_minimize");
  expect(invoke).not.toHaveBeenCalledWith(
    "session_disconnect",
    expect.anything(),
  );
  act(() => {
    [...host.querySelectorAll<HTMLButtonElement>("header button")]
      .find((button) => button.textContent === "Sessions")
      ?.click();
  });
  expect(minimize()).not.toBeNull();
  act(() => events?.onmessage({ type: "status", status: "disconnected" }));
  expect(minimize()).toBeNull();
});

it("starts in Terminal and remembers the default view for new connections", async () => {
  const selectedView = () =>
    host.querySelector('header [aria-pressed="true"]')?.textContent;
  const defaultView = () =>
    host.querySelector<HTMLSelectElement>('select[aria-label="Default view"]')!;

  await connect();
  expect(selectedView()).toBe("Terminal");

  act(() => settings().click());
  expect(defaultView().value).toBe("terminal");
  act(() => {
    defaultView().value = "blocks";
    defaultView().dispatchEvent(new Event("change", { bubbles: true }));
  });
  closeSettings();
  expect(selectedView()).toBe("Terminal");

  act(() => root.render(null));
  await act(() => Promise.resolve(root.render(<App />)));
  act(() => settings().click());
  expect(defaultView().value).toBe("blocks");
  closeSettings();
  await connect();
  expect(selectedView()).toBe("ShittyUI");
});

it("defaults to dark without a system preference and follows system theme changes", async () => {
  expect(documentUsesLight()).toBe(false);
  const setSystemLight = mockSystemTheme(true);
  const setTheme = vi.fn();
  vi.stubGlobal("ShittySystemBars", { setTheme });
  await restartApp();
  expect(documentUsesLight()).toBe(true);
  expect(setTheme).toHaveBeenLastCalledWith("light");
  expect(documentUsesEInk()).toBe(false);
  act(() => settings().click());
  expect(appearance().value).toBe("system");
  setSystemLight(false);
  expect(documentUsesLight()).toBe(false);
  expect(setTheme).toHaveBeenLastCalledWith("dark");
  setSystemLight(true);
  expect(documentUsesLight()).toBe(true);
});

it("reports theme and document visibility independently of window focus", async () => {
  const setSystemLight = mockSystemTheme(true);
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  await restartApp();
  await connect();
  const initial = vi
    .mocked(invoke)
    .mock.calls.find(([name]) => name === "session_connect");
  expect(initial?.[1]).toMatchObject({
    display: { theme: "light", visible: true },
  });
  const displays = () =>
    vi
      .mocked(invoke)
      .mock.calls.filter(([name]) => name === "session_display")
      .map(([, args]) => args);
  const count = displays().length;
  await act(() => {
    window.dispatchEvent(new Event("blur"));
    return Promise.resolve();
  });
  expect(displays()).toHaveLength(count);
  const visibility = (value: boolean) => {
    hidden.mockReturnValue(value);
    return act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
      return Promise.resolve();
    });
  };
  await visibility(true);
  setSystemLight(false);
  await act(() => Promise.resolve());
  await visibility(false);
  expect(displays().slice(count)).toEqual([
    { sessionId: 1, display: { theme: "light", visible: false } },
    { sessionId: 1, display: { theme: "dark", visible: false } },
    { sessionId: 1, display: { theme: "dark", visible: true } },
  ]);
});

it("uses System for a previous default and retains a previous E-ink opt-in", async () => {
  mockDisplayRefresh(true);
  mockSystemTheme(true);
  localStorage.removeItem("shitty:appearance");
  localStorage.setItem("shitty:renderer:eInk", "0");
  await restartApp();
  act(() => settings().click());
  expect(appearance().value).toBe("system");
  expect(documentUsesLight()).toBe(true);
  expect(documentUsesEInk()).toBe(false);

  mockSystemTheme(false);
  localStorage.setItem("shitty:renderer:eInk", "1");
  localStorage.removeItem("shitty:appearance");
  await restartApp();
  act(() => settings().click());
  await act(() => vi.waitFor(() => expect(appearance().value).toBe("eink")));
  expect(documentUsesEInk()).toBe(true);
  expect(localStorage.getItem("shitty:appearance")).toBe("eink");
  expect(localStorage.getItem("shitty:renderer:eInk")).toBeNull();
});

it("keeps the BOOX controls after a later support query fails", async () => {
  mockDisplayRefresh(true);
  await restartApp();
  await act(() => Promise.resolve(settings().click()));
  expect(host.textContent).toContain("Regional refresh");
  closeSettings();
  mockDisplayRefresh(false);
  await act(() => Promise.resolve(settings().click()));
  expect(host.textContent).toContain("Regional refresh");
});

it("remembers dark, light and E-ink choices and can return to System", async () => {
  const setSystemLight = mockSystemTheme(true);
  mockDisplayRefresh(true);
  await restartApp();
  act(() => settings().click());
  act(() => changeAppearance("dark"));
  expect(documentUsesEInk()).toBe(false);
  expect(documentUsesLight()).toBe(false);
  await restartApp();
  act(() => settings().click());
  expect(appearance().value).toBe("dark");

  setSystemLight(false);
  act(() => changeAppearance("light"));
  expect(documentUsesLight()).toBe(true);
  expect(documentUsesEInk()).toBe(false);
  await restartApp();
  act(() => settings().click());
  expect(appearance().value).toBe("light");

  await act(() =>
    vi.waitFor(() =>
      expect([...appearance().options].map((option) => option.value)).toContain(
        "eink",
      ),
    ),
  );
  act(() => changeAppearance("eink"));
  expect(documentUsesEInk()).toBe(true);
  await restartApp();
  act(() => settings().click());
  await act(() => vi.waitFor(() => expect(appearance().value).toBe("eink")));
  act(() => changeAppearance("system"));
  expect(documentUsesEInk()).toBe(false);
  setSystemLight(true);
  expect(documentUsesLight()).toBe(true);
});

it("remembers a bounded terminal font size across sessions and can restore the default", async () => {
  const size = () =>
    host.querySelector('[aria-label="Terminal font size"]')?.textContent;
  const button = (action: string) =>
    host.querySelector<HTMLButtonElement>(
      `[aria-label="${action} terminal font size"]`,
    )!;
  act(() => settings().click());
  expect(size()).toBe("16 px");
  expect(button("Reset").disabled).toBe(true);
  act(() => button("Increase").click());
  expect(size()).toBe("17 px");
  closeSettings();
  await connect();
  act(() => settings().click());
  expect(size()).toBe("17 px");
  act(() => button("Decrease").click());
  act(() => button("Decrease").click());
  expect(size()).toBe("15 px");
  await restartApp();
  act(() => settings().click());
  expect(size()).toBe("15 px");
  act(() => button("Reset").click());
  expect(localStorage.getItem("shitty:terminal-font-size")).toBe("16");
  for (const [stored, expected, action] of [
    ["0", "8 px", "Decrease"],
    ["999", "32 px", "Increase"],
    ["bad", "16 px", "Reset"],
  ] as const) {
    localStorage.setItem("shitty:terminal-font-size", stored);
    await restartApp();
    act(() => settings().click());
    expect(size()).toBe(expected);
    expect(button(action).disabled).toBe(true);
  }
});

it("offers the E-ink appearance only when native display support is available", async () => {
  const values = () => [...appearance().options].map((option) => option.value);

  mockDisplayRefresh(false);
  await restartApp();
  act(() => settings().click());
  expect(values()).toEqual(["system", "dark", "light"]);

  mockDisplayRefresh(true);
  await restartApp();
  act(() => settings().click());
  await act(() =>
    vi.waitFor(() =>
      expect(values()).toEqual(["system", "dark", "light", "eink"]),
    ),
  );
});

it("requests a display refresh from the E-ink settings after closing the sheet", async () => {
  const fallback = vi.mocked(invoke).getMockImplementation()!;
  let settingsWasOpen: boolean | undefined;
  const dialog = () => host.querySelector('[aria-label="Terminal settings"]');
  const refreshButton = () =>
    [...host.querySelectorAll("button")].find(
      (button) => button.textContent === "Refresh display",
    );
  vi.mocked(invoke).mockImplementation((command, args, options) => {
    if (command === "display_refresh_available") return Promise.resolve(true);
    if (command === "refresh_display") {
      settingsWasOpen = dialog() !== null;
      return Promise.resolve();
    }
    return fallback(command, args, options);
  });

  await act(() => Promise.resolve(settings().click()));
  expect(refreshButton()).toBeUndefined();
  await act(() => Promise.resolve(changeAppearance("eink")));
  expect(refreshButton()).toBeDefined();
  expect(invoke).not.toHaveBeenCalledWith("refresh_display");
  act(() => refreshButton()?.click());

  await act(() =>
    vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("refresh_display")),
  );
  expect(settingsWasOpen).toBe(false);
  expect(
    vi
      .mocked(invoke)
      .mock.calls.filter(([command]) => command === "refresh_display"),
  ).toHaveLength(1);
});

it("keeps the three BOOX refresh options independent across restarts", async () => {
  const fallback = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((command, args, options) =>
    command === "display_refresh_available"
      ? Promise.resolve(true)
      : fallback(command, args, options),
  );
  const toggle = (label: string) =>
    host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
  const fastScroll = () => toggle("Fast refresh while scrolling");
  const regional = () => toggle("Regional refresh");
  const clean = () => toggle("Clean refresh after large redraws");

  await act(() => Promise.resolve(settings().click()));
  expect(fastScroll().checked).toBe(false);
  expect(regional().checked).toBe(false);
  expect(clean().checked).toBe(false);
  await act(() => Promise.resolve(fastScroll().click()));
  expect(regional().checked).toBe(false);
  expect(clean().checked).toBe(false);

  await restartApp();
  await act(() => Promise.resolve(settings().click()));
  expect(fastScroll().checked).toBe(true);
  expect(regional().checked).toBe(false);
  expect(clean().checked).toBe(false);
  await act(() => Promise.resolve(fastScroll().click()));
  await act(() => Promise.resolve(regional().click()));

  await restartApp();
  await act(() => Promise.resolve(settings().click()));
  expect(fastScroll().checked).toBe(false);
  expect(regional().checked).toBe(true);
  await act(() => Promise.resolve(regional().click()));
  await act(() => Promise.resolve(clean().click()));

  await restartApp();
  await act(() => Promise.resolve(settings().click()));
  expect(fastScroll().checked).toBe(false);
  expect(regional().checked).toBe(false);
  expect(clean().checked).toBe(true);
});

it.each([
  ["[data-scroll]", 1],
  ["[data-wheel]", 1],
  ["[data-press]", 0],
])(
  "asks a BOOX panel for a fast scroll only while scrolling: %s",
  async (gesture, reports) => {
    localStorage.setItem("shitty:renderer:booxFastScroll", "1");
    mockDisplayRefresh(true);
    await restartApp();
    await connect();
    await act(() => Promise.resolve());
    act(() => host.querySelector<HTMLElement>(gesture)!.click());
    expect(
      vi
        .mocked(invoke)
        .mock.calls.filter(([command]) => command === "update_display"),
    ).toEqual(
      Array(reports).fill(["update_display", { update: { kind: "scroll" } }]),
    );
  },
);

it("keeps the display refresh action hidden when native support is unavailable", async () => {
  const fallback = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((command, args, options) =>
    command === "display_refresh_available"
      ? Promise.resolve(false)
      : fallback(command, args, options),
  );
  localStorage.setItem("shitty:appearance", "eink");
  act(() => root.render(null));
  await act(() => Promise.resolve(root.render(<App />)));
  await act(() => Promise.resolve(settings().click()));

  expect(invoke).toHaveBeenCalledWith("display_refresh_available");
  expect(host.textContent).not.toContain("Refresh display");
  expect(host.textContent).not.toContain("Fast refresh while scrolling");
  expect(host.textContent).not.toContain("Regional refresh");
  expect(host.textContent).not.toContain("Clean refresh after large redraws");
});

function chooseMosh() {
  const choice = host.querySelector<HTMLInputElement>(
    "details input[type=checkbox]",
  )!;
  act(() => choice.click());
  expect(host.querySelector('[aria-label="Remote workspace"]')).toBeNull();
}
it("keeps Mosh in Terminal, hides SSH-only tools and pauses input during roaming", async () => {
  chooseMosh();
  await connect();
  const args = vi
    .mocked(invoke)
    .mock.calls.find(([cmd]) => cmd === "session_connect")![1] as {
    events: { onmessage: (e: SessionEvent) => void };
  };
  expect(args).toMatchObject({ transport: "mosh", workspace: null });
  expect(host.querySelector("header")?.textContent).toContain("Mosh");
  act(() =>
    args.events.onmessage({ type: "shittyUiAvailable", available: false }),
  );
  const input = () =>
    host.querySelector<HTMLTextAreaElement>('[aria-label="Terminal input"]')!;
  act(() => args.events.onmessage({ type: "moshRoaming", waiting: true }));
  expect(host.textContent).toContain("Waiting for Mosh");
  expect(input().disabled).toBe(true);
  act(() => args.events.onmessage({ type: "moshRoaming", waiting: false }));
  expect(input().disabled).toBe(false);
  act(() => settings().click());
  expect(host.textContent).not.toContain("Start remote Pi");
  expect(host.textContent).not.toContain("Potty project jobs");
  expect(host.textContent).not.toContain("Port forwarding");
  expect(host.textContent).toContain("Disconnect");
});
it.each(["ssh", "zmx", "mosh"])(
  "connects by profile ID without a saved secret (%s)",
  async (mode) => {
    mockImageSupport();
    const persistent = mode === "zmx";
    const fallback = vi.mocked(invoke).getMockImplementation()!;
    const profiles = [
      {
        id: "2fac6921-5219-41e1-8d2e-abe0e8df9281",
        name: "Home workstation",
        host: "workstation.example",
        port: 2222,
        username: "fran",
        authentication: { type: "password", saved: true },
      },
    ];
    vi.mocked(invoke).mockImplementation((command, args, options) => {
      if (command === "server_vault_status")
        return Promise.resolve({
          available: true,
          exists: true,
          unlocked: false,
          profiles: [],
        });
      if (command === "server_vault_unlock")
        return Promise.resolve({
          available: true,
          exists: true,
          unlocked: true,
          profiles,
        });

      return fallback(command, args, options);
    });
    act(() => root.render(null));
    await act(() => Promise.resolve(root.render(<App />)));
    const savedServer = [...host.querySelectorAll("button")].find(
      (button) =>
        button.getAttribute("aria-label") === "Connect to Home workstation",
    );
    expect(savedServer).toBeDefined();
    if (mode === "mosh") chooseMosh();
    if (persistent) {
      vi.useFakeTimers();
      const field = host.querySelector<HTMLInputElement>(
        '[aria-label="Remote workspace"]',
      )!;
      act(() => {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value",
        )!.set!.call(field, "dev");
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
    }
    await act(() => Promise.resolve(savedServer!.click()));
    expect(
      vi
        .mocked(invoke)
        .mock.calls.find(
          ([command]) => command === "session_connect_profile",
        )?.[1],
    ).toMatchObject({
      profileId: profiles[0]!.id,
      display: { theme: "dark", visible: true },
      grid: { graphics: mode !== "mosh" },
      workspace: persistent ? "dev" : null,
      transport: mode === "mosh" ? "mosh" : "ssh",
      secret: null,
    });
    expect(invoke).not.toHaveBeenCalledWith(
      "session_connect",
      expect.anything(),
    );
    expect(host.querySelector("header")?.textContent).toContain(
      "workstation.example",
    );
    expect(
      host.querySelector('header [aria-pressed="true"]')?.textContent,
    ).toBe("Terminal");
    const calls = () =>
      vi
        .mocked(invoke)
        .mock.calls.filter(([cmd]) => cmd === "session_connect_profile");
    const latest = () =>
      (
        calls().at(-1)![1] as {
          events: { onmessage: (e: SessionEvent) => void };
        }
      ).events;
    act(() => latest().onmessage({ type: "status", status: "disconnected" }));
    if (!persistent) {
      expect(host.textContent).not.toContain("Cancel reconnect");
      return;
    }
    expect(host.textContent).toContain("Reconnecting to dev");
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(calls()).toHaveLength(2);
    expect(calls()[1]![1]).toMatchObject({
      secret: null,
      workspace: "dev",
      profileId: profiles[0]!.id,
    });
    act(() => {
      latest().onmessage({ type: "exitStatus", status: 0 });
      latest().onmessage({ type: "status", status: "disconnected" });
    });
    await act(() => vi.advanceTimersByTimeAsync(9000));
    expect(calls()).toHaveLength(2);
  },
);

it.each([false, true])(
  "creates, edits and uses bookmarks with no Android screen lock (existing vault: %s)",
  async (vaultExists) => {
    const fallback = vi.mocked(invoke).getMockImplementation()!;
    let stored: ServerBookmark[] = [];
    vi.mocked(invoke).mockImplementation((command, args, options) => {
      if (command === "server_vault_status") {
        return Promise.resolve({
          available: false,
          exists: vaultExists,
          unlocked: false,
          profiles: [],
          keys: [],
        });
      }
      if (command === "server_bookmarks") return Promise.resolve([...stored]);
      if (command === "server_bookmarks_update") {
        const { change } = args as {
          change:
            | { type: "save"; bookmark: ServerBookmark }
            | { type: "delete"; id: string };
        };
        if (change.type === "save") {
          stored = [
            ...stored.filter((item) => item.id !== change.bookmark.id),
            change.bookmark,
          ];
        } else {
          stored = stored.filter((item) => item.id !== change.id);
        }
        return Promise.resolve([...stored]);
      }
      return fallback(command, args, options);
    });
    const restart = async () => {
      act(() => root.render(null));
      await act(() => Promise.resolve(root.render(<App />)));
    };
    const click = async (name: string) => {
      const button = [...host.querySelectorAll("button")].find(
        (element) =>
          (element.getAttribute("aria-label") ??
            element.textContent?.trim()) === name,
      );
      expect(button, name).toBeDefined();
      await act(() => Promise.resolve(button!.click()));
    };
    const input = (label: string) => {
      const field = [...host.querySelectorAll("label")]
        .find((element) => element.textContent?.trim() === label)
        ?.querySelector("input");
      expect(field, label).toBeDefined();
      return field!;
    };
    const enter = (label: string, value: string) => {
      const element = input(label);
      act(() => {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value",
        )!.set!.call(element, value);
        element.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };

    await restart();
    await click("Server bookmarks");
    await click("Add bookmark");
    expect(host.querySelector('input[type="password"]')).toBeNull();
    enter("Name", "Workstation");
    enter("Host", "workstation.example");
    enter("Port", "2222");
    enter("Username", "fran");
    await click("Save bookmark");
    expect(typeof stored[0]?.id).toBe("string");
    expect(stored).toEqual([
      {
        id: stored[0]?.id,
        name: "Workstation",
        host: "workstation.example",
        port: 2222,
        username: "fran",
      },
    ]);
    expect(invoke).not.toHaveBeenCalledWith("server_vault_unlock");
    expect(invoke).not.toHaveBeenCalledWith(
      "server_profile_save",
      expect.anything(),
    );

    await restart();
    await click("Server bookmarks");
    await click("Edit Workstation");
    enter("Name", "Office");
    await click("Save bookmark");
    await click("Open Office");
    expect(input("Host").value).toBe("workstation.example");
    expect(input("Port").value).toBe("2222");
    expect(input("Username").value).toBe("fran");
    expect(input("Password").value).toBe("");
    expect(invoke).not.toHaveBeenCalledWith(
      "session_connect",
      expect.anything(),
    );

    enter("Password", "test-only-credential");
    await click("Connect");
    expect(
      vi
        .mocked(invoke)
        .mock.calls.find(([command]) => command === "session_connect")?.[1],
    ).toMatchObject({
      options: {
        host: "workstation.example",
        port: 2222,
        username: "fran",
        authentication: {
          type: "password",
          password: "test-only-credential",
        },
      },
    });
    expect(Object.values(window.localStorage).join(" ")).not.toContain(
      "test-only-credential",
    );
    expect(JSON.stringify(stored)).not.toContain("test-only-credential");
    await restart();
    await click("Server bookmarks");
    await click("Edit Office");
    await click("Delete bookmark");
    expect(host.textContent).toContain("No server bookmarks");
    expect(stored).toEqual([]);
  },
);

it("saves extra keys in the chosen order and sends them through the session queue", async () => {
  const storageKey = "shitty:key-row-shortcuts";
  localStorage.setItem(
    storageKey,
    "Home,Ctrl+R,Home,bad,__proto__,constructor",
  );
  await restartApp();
  act(() => settings().click());
  const add = host.querySelector<HTMLSelectElement>(
    '[aria-label="Add extra key"]',
  )!;
  const button = (label: string) =>
    host.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!;
  expect(localStorage.getItem(storageKey)).toBe("Home,Ctrl+R");
  expect(
    [...add.options].find((option) => option.value === "Home")?.disabled,
  ).toBe(true);
  expect(button("Move Home up").disabled).toBe(true);
  expect(button("Move Ctrl+R down").disabled).toBe(true);

  for (const value of ["F12", "Delete"]) {
    act(() => {
      add.value = value;
      add.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(add.value).toBe("");
  }
  act(() => button("Move F12 up").click());
  act(() => button("Move Home down").click());
  act(() => button("Remove Delete").click());
  expect(localStorage.getItem(storageKey)).toBe("F12,Home,Ctrl+R");
  await restartApp();
  await connect();
  const keys = [...keyRow()!.querySelectorAll("button")];
  const start = keys.findIndex((key) => key.textContent === "Tab") + 1;
  const extras = keys.slice(start, start + 3);
  expect(extras.map((key) => key.textContent)).toEqual([
    "F12",
    "Home",
    "Ctrl+R",
  ]);
  const sent = () =>
    vi
      .mocked(invoke)
      .mock.calls.filter(([command]) => command === "session_key")
      .map(([, args]) => args);
  let release!: () => void;
  const first = new Promise<void>((resolve) => {
    release = resolve;
  });
  const fallback = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((command, args, options) =>
    command === "session_key" && sent().length === 1
      ? first
      : fallback(command, args, options),
  );
  await act(() => {
    for (const key of extras) key.click();
    return Promise.resolve();
  });
  expect(sent()).toMatchObject([
    { sessionId: 1, input: { code: { kind: "function", value: 12 } } },
  ]);
  await act(() => {
    release();
    return first;
  });
  expect(sent()).toMatchObject([
    { sessionId: 1, input: { code: { kind: "function", value: 12 } } },
    { sessionId: 1, input: { code: { kind: "home" } } },
    {
      sessionId: 1,
      input: {
        code: { kind: "character", value: "r" },
        modifiers: { control: true },
      },
    },
  ]);

  act(() => settings().click());
  const reset = [...host.querySelectorAll("button")].find(
    (key) => key.textContent === "Reset extra keys",
  )!;
  act(() => reset.click());
  expect(reset.disabled).toBe(true);
  expect(localStorage.getItem(storageKey)).toBe("");
  closeSettings();
  expect(keyRow()?.textContent).not.toContain("F12");
  expect(keyRow()?.textContent).toContain("Tab");
});

it("sets key row visibility before connecting and keeps Settings reachable with both bars hidden", async () => {
  act(() => settings().click());
  expect(preference().value).toBe("always");
  changePreference("never");
  act(() => host.querySelector<HTMLButtonElement>('[role="switch"]')?.click());
  closeSettings();

  act(() => root.render(null));
  await act(() => Promise.resolve(root.render(<App />)));
  await connect();
  expect(host.querySelector("header")).toBeNull();
  expect(keyRow()).toBeNull();
  act(() => settings().click());
  expect(preference().value).toBe("never");
  changePreference("always");
  closeSettings();
  expect(keyRow()).not.toBeNull();
  expect(invoke).not.toHaveBeenCalledWith(
    "session_disconnect",
    expect.anything(),
  );
});

it("follows native keyboard visibility and accepts hardware keys with the row hidden", async () => {
  act(() => settings().click());
  changePreference("with-keyboard");
  closeSettings();
  await connect();
  const input = host.querySelector<HTMLTextAreaElement>(
    '[aria-label="Terminal input"]',
  )!;
  act(() => input.focus());
  expect(keyRow()).toBeNull();
  act(() => {
    window.__SHITTY_IME_VISIBLE__ = true;
    window.dispatchEvent(new Event("shitty:ime-visibility"));
  });
  expect(keyRow()).not.toBeNull();
  act(() => {
    window.__SHITTY_IME_VISIBLE__ = false;
    window.dispatchEvent(new Event("shitty:ime-visibility"));
  });
  expect(keyRow()).toBeNull();
  expect(document.activeElement).toBe(input);
  act(() => {
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "d", ctrlKey: true, bubbles: true }),
    );
  });
  await act(() => Promise.resolve());
  const sentKey = vi
    .mocked(invoke)
    .mock.calls.find(([command]) => command === "session_key");
  expect(sentKey?.[1]).toMatchObject({
    sessionId: 1,
    input: {
      code: { kind: "character", value: "d" },
      modifiers: { control: true },
    },
  });
});

const sessionButton = (label: string) =>
  [...host.querySelectorAll("button")].find(
    (element) =>
      element.getAttribute("aria-label") === label ||
      element.textContent === label,
  );

async function clickSessionButton(label: string) {
  const button = sessionButton(label);
  expect(button, label).toBeDefined();
  await act(() => Promise.resolve(button!.click()));
}

it.each([
  ["desktop", "Open local shell", "Local shell"],
  ["termux", "Open Termux shell", "Termux shell"],
])(
  "opens a %s PTY only on request and switches between it and a live SSH session",
  async (kind, launch, title) => {
    expect(sessionButton(launch)).toBeUndefined();
    let local!: { onmessage: (event: SessionEvent) => void };
    const fallback = vi.mocked(invoke).getMockImplementation()!;
    vi.mocked(invoke).mockImplementation((command, args, options) => {
      if (command === "session_local_kind") return Promise.resolve(kind);
      if (command === "session_local_start") {
        expect(Object.keys(args!).sort()).toEqual([
          "display",
          "events",
          "grid",
        ]);
        local = (args as { events: typeof local }).events;
        local.onmessage({ type: "status", status: "connected" });
        return Promise.resolve(2);
      }
      if (command === "session_disconnect")
        local.onmessage({ type: "status", status: "disconnected" });
      return fallback(command, args, options);
    });
    await restartApp();
    expect(sessionButton(launch)).toBeDefined();
    expect(invoke).not.toHaveBeenCalledWith(
      "session_local_start",
      expect.anything(),
    );
    await connect();
    await clickSessionButton("Sessions");
    const remote = host
      .querySelector("li > button")!
      .getAttribute("aria-label")!;
    if (kind === "termux")
      act(() =>
        sessionButton(launch)!
          .closest("details")!
          .querySelector("summary")!
          .click(),
      );
    await clickSessionButton(launch);
    expect(host.querySelector("h1")?.textContent).toContain(title);
    await clickSessionButton("Sessions");
    await clickSessionButton(remote);
    expect(host.querySelector("h1")?.textContent).not.toContain(title);
    await clickSessionButton("Sessions");
    await clickSessionButton(title);
    expect(host.querySelector("h1")?.textContent).toContain(title);
    expect(host.textContent).not.toContain("ShittyUI");
    expect(host.querySelector('[aria-label="Terminal input"]')).not.toBeNull();
    act(() => settings().click());
    expect(host.textContent).not.toMatch(
      /Port forwarding|Pi coding agent|Potty jobs/i,
    );
    await clickSessionButton("End shell");
    expect(host.querySelector("h1")?.textContent).toBe("Sessions");
    expect(host.querySelectorAll("li")).toHaveLength(1);
    expect(host.querySelector("li")?.textContent).toContain("Disconnect");
    expect(invoke).toHaveBeenCalledWith("session_disconnect", { sessionId: 2 });
    expect(invoke).not.toHaveBeenCalledWith(
      "session_ui_snapshot",
      expect.objectContaining({ sessionId: 2 }),
    );
  },
);

it("explains Termux before requesting permission and retries only on a new tap", async () => {
  const fallback = vi.mocked(invoke).getMockImplementation()!;
  let attempts = 0;
  vi.mocked(invoke).mockImplementation((command, args, options) => {
    if (command === "session_local_kind") return Promise.resolve("termux");
    if (command === "session_local_start") {
      expect(Object.keys(args!).sort()).toEqual(["display", "events", "grid"]);
      if (++attempts === 1)
        return Promise.reject(new Error("Termux permission denied."));
      const { events } = args as {
        events: { onmessage: (event: SessionEvent) => void };
      };
      events.onmessage({ type: "status", status: "connected" });
      return Promise.resolve(3);
    }
    return fallback(command, args, options);
  });
  await restartApp();
  const setup = sessionButton("Open Termux shell")!.closest("details")!;
  expect(setup.open).toBe(false);
  act(() => setup.querySelector("summary")!.click());
  expect(setup.textContent).toContain("allow-external-apps=true");
  expect(setup.textContent).toContain("pkg install python");
  expect(attempts).toBe(0);
  await clickSessionButton("Open Termux shell");
  expect(host.textContent).toContain("Termux permission denied.");
  expect(attempts).toBe(1);
  await clickSessionButton("Open Termux shell");
  expect(host.querySelector("h1")?.textContent).toContain("Termux shell");
  expect(host.querySelector("h1")?.textContent).toContain("This device");
  expect(host.textContent).not.toContain("ShittyUI");
  expect(invoke).not.toHaveBeenCalledWith("session_connect", expect.anything());
  expect(attempts).toBe(2);
});

it("reports local startup failures on the connection screen without trying SSH", async () => {
  const fallback = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((command, args, options) => {
    if (command === "session_local_kind") return Promise.resolve("desktop");
    if (command === "session_local_start")
      return Promise.reject(
        new Error("Could not start the local login shell."),
      );
    return fallback(command, args, options);
  });
  await restartApp();
  await clickSessionButton("Open local shell");
  expect(host.textContent).toContain("Could not start the local login shell.");
  expect(host.querySelector("form")).not.toBeNull();
  expect(invoke).not.toHaveBeenCalledWith("session_connect", expect.anything());
});

it("sends a key-row tap once and applies a sticky modifier to one hardware key", async () => {
  await connect();
  const input = host.querySelector<HTMLTextAreaElement>(
    '[aria-label="Terminal input"]',
  )!;
  const buttons = [...keyRow()!.querySelectorAll("button")];
  act(() => buttons.find((button) => button.textContent === "Tab")!.click());
  act(() => buttons.find((button) => button.textContent === "Ctrl")!.click());
  for (const key of ["p", "x"]) {
    await act(() => {
      for (const type of ["keydown", "keyup"]) {
        input.dispatchEvent(
          new KeyboardEvent(type, { key, bubbles: true, cancelable: true }),
        );
      }
      return Promise.resolve();
    });
  }
  const inputs = vi
    .mocked(invoke)
    .mock.calls.filter(([cmd]) => cmd === "session_key")
    .map(([, args]) => args);
  expect(inputs).toMatchObject([
    { input: { action: "tap", code: { kind: "tab" } } },
    { input: { action: "press", modifiers: { control: true } } },
    { input: { action: "release", modifiers: { control: true } } },
    { input: { action: "press", modifiers: { control: false } } },
    { input: { action: "release", modifiers: { control: false } } },
  ]);
});

it("switches two live sessions and disconnects only the selected connection", async () => {
  const channels = new Map<
    number,
    { onmessage: (event: SessionEvent) => void }
  >();
  const fallback = vi.mocked(invoke).getMockImplementation()!;
  let nextId = 1;
  vi.mocked(invoke).mockImplementation((command, args, options) => {
    if (command === "session_connect") {
      const id = nextId++;
      const channel = (
        args as { events: { onmessage: (event: SessionEvent) => void } }
      ).events;
      channels.set(id, channel);
      channel.onmessage({ type: "status", status: "connected" });
      channel.onmessage({
        type: "title",
        title: id === 1 ? "First shell" : "Second shell",
      });
      return Promise.resolve(id);
    }
    if (command === "session_disconnect") {
      const { sessionId } = args as { sessionId: number };
      channels
        .get(sessionId)
        ?.onmessage({ type: "status", status: "disconnected" });
    }
    return fallback(command, args, options);
  });
  const click = (label: string) => {
    const button = sessionButton(label);
    expect(button, label).toBeDefined();
    act(() => button!.click());
  };
  const back = () => {
    const event = new Event("shitty:back", { cancelable: true });
    act(() => {
      window.dispatchEvent(event);
    });
    return event.defaultPrevented;
  };
  const sendKey = async () => {
    act(() => {
      host.querySelector('[aria-label="Terminal input"]')!.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "d",
          ctrlKey: true,
          bubbles: true,
        }),
      );
    });
    await act(() => Promise.resolve());
    return vi
      .mocked(invoke)
      .mock.calls.filter(([command]) => command === "session_key")
      .at(-1)?.[1];
  };
  await connect();
  click("ShittyUI");
  act(() => settings().click());
  expect(back()).toBe(true);
  expect(host.querySelector('[aria-label="Terminal settings"]')).toBeNull();
  expect(host.querySelector('[aria-label="Terminal input"]')).not.toBeNull();
  expect(back()).toBe(true);
  expect(back()).toBe(false);
  click("New connection");
  await connect();
  expect(await sendKey()).toMatchObject({ sessionId: 2 });
  expect(invoke).toHaveBeenCalledWith("session_display", {
    sessionId: 1,
    display: { theme: "dark", visible: false },
  });
  act(() =>
    channels.get(2)?.onmessage({ type: "title", title: "First shell" }),
  );
  click("Sessions");
  click("First shell · Session 1");
  expect(
    [...host.querySelectorAll('[aria-pressed="true"]')].map(
      (element) => element.textContent,
    ),
  ).toContain("ShittyUI");
  expect(await sendKey()).toMatchObject({ sessionId: 1 });
  expect(invoke).toHaveBeenCalledWith("session_display", {
    sessionId: 1,
    display: { theme: "dark", visible: true },
  });
  expect(invoke).toHaveBeenCalledWith("session_display", {
    sessionId: 2,
    display: { theme: "dark", visible: false },
  });
  act(() =>
    channels
      .get(2)
      ?.onmessage({ type: "title", title: "Second shell updated" }),
  );
  expect(document.title).toBe("First shell — shitty");
  click("Sessions");
  click("Disconnect First shell");
  click("Second shell updated");
  expect(await sendKey()).toMatchObject({ sessionId: 2 });
  expect(
    vi
      .mocked(invoke)
      .mock.calls.filter(([command]) => command === "session_disconnect"),
  ).toEqual([["session_disconnect", { sessionId: 1 }]]);
});

it("waits for authentication before accepting input or timing out the integration", async () => {
  vi.useFakeTimers();
  let events!: { onmessage: (event: SessionEvent) => void };
  const fallback = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((command, args, options) => {
    if (command === "session_connect") {
      events = (args as { events: typeof events }).events;
      return Promise.resolve(1);
    }
    return fallback(command, args, options);
  });
  await connect();
  const input = host.querySelector<HTMLTextAreaElement>(
    '[aria-label="Terminal input"]',
  )!;
  expect(input.disabled).toBe(true);
  expect(host.textContent).toContain("Connecting…");
  act(() => events.onmessage({ type: "status", status: "authenticating" }));
  expect(host.textContent).toContain("Authenticating…");
  expect(keyRow()).toBeNull();
  act(() => {
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
  });
  expect(invoke).not.toHaveBeenCalledWith("session_key", expect.anything());
  await act(async () => {
    await vi.advanceTimersByTimeAsync(12000);
  });
  act(() => events.onmessage({ type: "status", status: "connected" }));
  expect(input.disabled).toBe(false);
  const blocks = host.querySelector<HTMLButtonElement>(
    'header [aria-pressed="false"]',
  )!;
  act(() => blocks.click());
  expect(blocks.getAttribute("aria-pressed")).toBe("true");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(8000);
  });
  expect(blocks.disabled).toBe(true);
  expect(host.querySelector('header [aria-pressed="true"]')?.textContent).toBe(
    "Terminal",
  );
});

it("keeps classic selection local and returns from either the key row or Settings", async () => {
  vi.useFakeTimers();
  const frame = snapshots.demoSnapshot();
  Object.defineProperty(frame, "mouseTracking", { value: true });
  vi.spyOn(snapshots, "decodeSnapshot").mockReturnValue(frame);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", {
    userAgent: "Android",
    clipboard: { writeText },
  });
  await connect();
  await act(async () => vi.advanceTimersByTimeAsync(32));
  const input = () => host.querySelector('[aria-label="Terminal input"]');
  const select = () =>
    host.querySelector('main[aria-label="Select terminal text"]');
  const click = (name: string) =>
    act(() => {
      [...host.querySelectorAll("button")]
        .find((button) => button.textContent === name)!
        .click();
    });
  click("Select");
  expect(input()).toBeNull();
  expect(select()).not.toBeNull();
  const back = new Event("shitty:back", { cancelable: true });
  act(() => {
    window.dispatchEvent(back);
  });
  expect(back.defaultPrevented).toBe(true);
  expect(input()).not.toBeNull();
  expect(writeText).not.toHaveBeenCalled();

  act(() => settings().click());
  changePreference("never");
  click("Select terminal text");
  click("Select all");
  await act(() => {
    select()!.dispatchEvent(
      new KeyboardEvent("keydown", { key: "c", ctrlKey: true, bubbles: true }),
    );
    return Promise.resolve();
  });
  expect(writeText).toHaveBeenCalledOnce();
  expect(writeText).toHaveBeenCalledWith(
    expect.stringContaining("shitty - Ghostty terminal"),
  );
  expect(input()).not.toBeNull();
  expect(host.textContent).toContain("Copied to clipboard.");
  expect(keyRow()).toBeNull();
  const commands = vi.mocked(invoke).mock.calls.map(([command]) => command);
  expect(commands).not.toContain("session_key");
  expect(commands).not.toContain("session_mouse");
  expect(commands).not.toContain("session_scroll");
});

it("routes modified Enter and keeps a live HTML screen if the shell feed disappears", async () => {
  vi.useFakeTimers();
  vi.spyOn(snapshots, "decodeSnapshot").mockReturnValue(
    snapshots.demoSnapshot(),
  );
  const derive = vi.spyOn(liveVt, "deriveLiveVtModel");
  const fallback = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((command, args, options) => {
    if (command === "session_ui_snapshot")
      return Promise.resolve({
        version: 2,
        revision: 1,
        integration: "active",
        items: [
          {
            kind: "command",
            phase: "running",
            id: 1,
            command: "pi",
            workingDirectory: null,
            commandTruncated: false,
            outputTruncated: false,
            exitStatus: null,
            cursorOffset: null,
            output: [],
          },
        ],
      });
    return fallback(command, args, options);
  });
  await connect();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(32);
  });
  expect(derive).not.toHaveBeenCalled();
  act(() =>
    host
      .querySelector<HTMLButtonElement>('header [aria-pressed="false"]')!
      .click(),
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(32);
  });
  expect(derive).toHaveBeenCalled();
  expect(host.querySelector('[aria-label="Stop command"]')).not.toBeNull();
  const shift = [...keyRow()!.querySelectorAll("button")].find(
    (button) => button.textContent === "Shift",
  )!;
  const enter = keyRow()!.querySelector<HTMLButtonElement>(
    '[aria-label="Enter"]',
  )!;
  act(() => shift.click());
  act(() => enter.click());
  const input = host.querySelector<HTMLTextAreaElement>(
    '[aria-label="Terminal input"]',
  )!;
  act(() => {
    input.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        shiftKey: true,
      }),
    );
  });
  await act(async () => {
    enter.click();
    await vi.advanceTimersByTimeAsync(0);
  });
  const keys = vi
    .mocked(invoke)
    .mock.calls.filter(([cmd]) => cmd === "session_key")
    .map(([, args]) => args);
  expect(keys).toMatchObject(
    [true, true, false].map((shift) => ({
      sessionId: 1,
      input: { code: { kind: "enter" }, modifiers: { shift } },
    })),
  );
  const { events } = vi
    .mocked(invoke)
    .mock.calls.find(([cmd]) => cmd === "session_connect")![1] as {
    events: { onmessage: (event: SessionEvent) => void };
  };
  act(() => events.onmessage({ type: "shittyUiAvailable", available: false }));
  expect(host.querySelector('header [aria-pressed="true"]')?.textContent).toBe(
    "ShittyUI",
  );
  expect(host.querySelector("[data-html-screen]")).not.toBeNull();
  expect(host.querySelector('[aria-label="Command composer"]')).toBeNull();
  act(() =>
    host
      .querySelector<HTMLButtonElement>('header [aria-pressed="false"]')!
      .click(),
  );
  expect(host.querySelector("[data-html-screen]")).toBeNull();
});

it("keeps the web preview independent of native IPC", async () => {
  act(() => root.render(null));
  vi.mocked(isTauri).mockReturnValue(false);
  vi.mocked(invoke).mockClear();
  await act(() => Promise.resolve(root.render(<App />)));
  expect(host.textContent).toContain("Browser preview");
  expect(host.querySelector("fieldset")?.disabled).toBe(true);
  const click = (name: string) =>
    act(() => {
      [...host.querySelectorAll("button")]
        .find((b) => b.textContent === name)!
        .click();
    });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  click("Preview ShittyUI");
  expect(host.querySelectorAll("article")).toHaveLength(4);
  expect(host.textContent).toContain("Sample history");
  expect(host.querySelector('a[href="/playground.html"]')).toBeTruthy();
  expect(host.querySelector("form")).toBeNull();
  click("Close preview");
  expect(host.textContent).toContain("Browser preview");
  expect(invoke).not.toHaveBeenCalled();
});

it("waits for Pi state and keeps extension dialogs on their own live session", async () => {
  await connect();
  act(() => settings().click());
  const click = async (label: string) => {
    const button = [...host.querySelectorAll("button")].find(
      (b) => b.textContent === label,
    );
    expect(button).toBeDefined();
    await act(() => Promise.resolve(button!.click()));
  };
  await click("Start remote Pi");
  const { events } = vi
    .mocked(invoke)
    .mock.calls.find(([cmd]) => cmd === "agent_open")![1] as {
    events: { onmessage: (event: import("./agentState").AgentEvent) => void };
  };
  expect(host.textContent).toContain("Pi · starting");
  act(() => events.onmessage({ kind: "idle" }));
  const field = host.querySelector("textarea")!;
  act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value",
    )!.set!.call(field, "hello");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click("Send");
  expect(invoke).toHaveBeenCalledWith("agent_action", {
    sessionId: 1,
    action: { type: "prompt", message: "hello" },
  });
  await click("Stop");
  expect(invoke).toHaveBeenCalledWith("agent_action", {
    sessionId: 1,
    action: { type: "abort" },
  });
  await click("Terminal");
  act(() =>
    events.onmessage({
      kind: "question",
      id: "a",
      title: "Continue?",
      text: "Check review",
      method: "confirm",
      options: [],
      timeout: null,
      prefill: "",
      overflow: false,
    }),
  );
  await click("Pi · Answer");
  expect(host.textContent).toContain("Continue?");
  await click("Cancel");
  expect(invoke).toHaveBeenCalledWith("agent_action", {
    sessionId: 1,
    action: { type: "cancel", id: "a" },
  });
  act(() => events.onmessage({ kind: "closed", text: "" }));
  expect(host.textContent).toContain("Restart");
  expect(
    vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === "agent_open"),
  ).toHaveLength(1);
});

it.each([
  "ssh-ed25519",
  "ecdsa-sha2-nistp384",
  "ssh-mldsa44-ed25519",
  "ssh-mldsa87-p384",
])("requests the selected vault key algorithm %s", async (algorithm) => {
  const fallback = vi.mocked(invoke).getMockImplementation()!;
  const status = {
    exists: true,
    unlocked: true,
    available: true,
    keys: [],
    profiles: [],
  };
  vi.mocked(invoke).mockImplementation((cmd, args, opts) =>
    cmd === "server_vault_status" || cmd === "key_generate"
      ? Promise.resolve(status)
      : fallback(cmd, args, opts),
  );
  act(() => root.render(null));
  await act(() => Promise.resolve(root.render(<App />)));
  act(() =>
    [...host.querySelectorAll("button")]
      .find((b) => b.textContent === "Keys")!
      .click(),
  );
  const choice = host.querySelector<HTMLSelectElement>(
    '[aria-describedby="algorithm-hint"]',
  )!;
  expect(choice.value).toBe("ssh-ed25519");
  act(() => {
    choice.value = algorithm;
    choice.dispatchEvent(new Event("change", { bubbles: true }));
  });
  if (algorithm.startsWith("ssh-mldsa"))
    expect(host.querySelector("#algorithm-hint")?.textContent).toContain(
      algorithm,
    );
  const name = host.querySelector<HTMLInputElement>('[aria-label="Key name"]')!;
  act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(name, "Tablet");
    name.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(() =>
    Promise.resolve(
      host.querySelector<HTMLButtonElement>('button[type="submit"]')!.click(),
    ),
  );
  expect(invoke).toHaveBeenCalledWith("key_generate", {
    algorithm,
    name: "Tablet",
  });
});

it("offers port forwarding only on a live SSH session and leaves it idle until expanded", async () => {
  act(() => settings().click());
  expect(host.textContent).not.toContain("Port forwarding");
  closeSettings();
  await connect();
  act(() => settings().click());
  expect(host.textContent).toContain("Port forwarding");
  expect(
    vi
      .mocked(invoke)
      .mock.calls.filter(([name]) => name.startsWith("session_forward_")),
  ).toEqual([]);
});

it("keeps Potty idle through SSH login and opening the job viewer", async () => {
  flags.preview = false;
  await restartApp();
  await connect();
  act(() => settings().click());
  const jobs = [...host.querySelectorAll("summary")].find(
    (summary) => summary.textContent === "Potty project jobs",
  );
  expect(jobs).toBeDefined();
  act(() => jobs!.click());
  expect(
    vi.mocked(invoke).mock.calls.filter(([name]) => name.startsWith("potty_")),
  ).toEqual([]);
});

it("uses the classic grid without pulling a feed or rewriting the preview preference", async () => {
  flags.preview = false;
  window.localStorage.setItem("shitty:default-view", "blocks");
  vi.mocked(isTauri).mockReturnValue(false);
  await act(() => Promise.resolve(root.render(<App key="classic" />)));
  expect(host.textContent).not.toContain("Preview ShittyUI");
  vi.mocked(isTauri).mockReturnValue(true);
  await act(() => Promise.resolve(root.render(<App key="classic-native" />)));
  await connect();
  expect(host.querySelector("[data-html-screen]")).toBeNull();
  expect(host.textContent).not.toContain("ShittyUI");
  act(() => settings().click());
  expect(host.querySelector('[aria-label="Default view"]')).toBeNull();
  expect(host.textContent).not.toContain("Presentation");
  expect(window.localStorage.getItem("shitty:default-view")).toBe("blocks");
  expect(vi.mocked(invoke).mock.calls.map(([name]) => name)).not.toContain(
    "session_ui_snapshot",
  );
});

it.each(["missing zmx", "ended", "failed to end"])(
  "reconnects a saved workspace only while it may still be running (%s)",
  async (ending) => {
    const fallback = vi.mocked(invoke).getMockImplementation()!;
    const vault = {
      available: true,
      exists: true,
      unlocked: true,
      keys: [],
      profiles: [
        {
          id: "2fac6921-5219-41e1-8d2e-abe0e8df9281",
          name: "Home workstation",
          host: "workstation.example",
          port: 22,
          username: "dev",
          authentication: { type: "password", saved: true },
        },
      ],
    };
    vi.mocked(invoke).mockImplementation((command, args, options) => {
      if (command === "server_vault_status") return Promise.resolve(vault);
      if (command === "terminate_workspace" && ending === "failed to end")
        return Promise.reject(new Error("Termination timed out."));
      return fallback(command, args, options);
    });
    act(() => root.render(null));
    await act(() => Promise.resolve(root.render(<App />)));
    const type = (label: string, value: string) =>
      act(() => {
        const field = host.querySelector<HTMLInputElement>(
          `[aria-label="${label}"]`,
        )!;
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value",
        )!.set!.call(field, value);
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
    type("Remote workspace", "dev");
    await act(() =>
      Promise.resolve(
        host
          .querySelector<HTMLButtonElement>(
            '[aria-label="Connect to Home workstation"]',
          )!
          .click(),
      ),
    );
    const { events } = vi
      .mocked(invoke)
      .mock.calls.find(
        ([command]) => command === "session_connect_profile",
      )![1] as { events: { onmessage: (event: SessionEvent) => void } };
    if (ending === "missing zmx") {
      act(() => {
        events.onmessage({ type: "exitStatus", status: 127 });
        events.onmessage({ type: "error", message: "Install zmx." });
      });
    } else {
      act(() => settings().click());
      type("Confirm workspace name", "dev");
      await act(() =>
        Promise.resolve(
          [...host.querySelectorAll("button")]
            .find((button) => button.textContent === "End workspace")!
            .click(),
        ),
      );
      expect(invoke).toHaveBeenCalledWith("terminate_workspace", {
        sessionId: 1,
        confirmedName: "dev",
      });
    }
    act(() => events.onmessage({ type: "status", status: "disconnected" }));
    expect(host.textContent.includes("Reconnecting to dev")).toBe(
      ending === "failed to end",
    );
    if (ending === "missing zmx")
      expect(host.textContent).toContain("Install zmx.");
  },
);
