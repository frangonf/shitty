import { act } from "react";
import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import App from "./App";
import type { ServerBookmark } from "./ServerBookmarks";
import type { SessionEvent } from "./sessionState";

vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {},
  invoke: vi.fn(),
  isTauri: () => true,
}));
vi.mock("./terminal/TerminalView", () => ({ TerminalView: () => null }));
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
  vi.mocked(invoke).mockImplementation((command) => {
    if (command === "session_connect") return Promise.resolve(1);
    if (command === "key_store_list") {
      return Promise.resolve({ available: false, keys: [] });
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
  act(() => root.unmount());
  host.remove();
  window.localStorage.clear();
  delete window.__SHITTY_IME_VISIBLE__;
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

it("minimizes live sessions from the header and the session list", async () => {
  let events: { onmessage: (event: SessionEvent) => void } | undefined;
  const fallback = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((command, args, options) => {
    if (command === "session_connect") {
      events = (args as { events: NonNullable<typeof events> }).events;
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
  await restartApp();
  expect(documentUsesLight()).toBe(true);
  expect(documentUsesEInk()).toBe(false);
  act(() => settings().click());
  expect(appearance().value).toBe("system");
  setSystemLight(false);
  expect(documentUsesLight()).toBe(false);
  setSystemLight(true);
  expect(documentUsesLight()).toBe(true);
});

it("uses System for a previous default and retains a previous E-ink opt-in", async () => {
  mockDisplayRefresh(true);
  mockSystemTheme(true);
  localStorage.setItem("shitty:renderer:eInk", "0");
  await restartApp();
  act(() => settings().click());
  expect(appearance().value).toBe("system");
  expect(documentUsesLight()).toBe(true);
  expect(documentUsesEInk()).toBe(false);

  mockSystemTheme(false);
  localStorage.setItem("shitty:renderer:eInk", "1");
  await restartApp();
  act(() => settings().click());
  await act(() => vi.waitFor(() => expect(appearance().value).toBe("eink")));
  expect(documentUsesEInk()).toBe(true);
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

it("keeps the display refresh action hidden when native support is unavailable", async () => {
  const fallback = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((command, args, options) =>
    command === "display_refresh_available"
      ? Promise.resolve(false)
      : fallback(command, args, options),
  );
  localStorage.setItem("shitty:renderer:eInk", "1");
  act(() => root.render(null));
  await act(() => Promise.resolve(root.render(<App />)));
  await act(() => Promise.resolve(settings().click()));

  expect(invoke).toHaveBeenCalledWith("display_refresh_available");
  expect(host.textContent).not.toContain("Refresh display");
  expect(host.textContent).not.toContain("Fast refresh while scrolling");
  expect(host.textContent).not.toContain("Regional refresh");
  expect(host.textContent).not.toContain("Clean refresh after large redraws");
});

it("unlocks saved servers and connects by profile ID without a saved secret in the request", async () => {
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
    if (command === "session_connect_profile") return Promise.resolve(1);
    return fallback(command, args, options);
  });
  act(() => root.render(null));
  await act(() => Promise.resolve(root.render(<App />)));
  const savedServer = [...host.querySelectorAll("button")].find(
    (button) =>
      button.getAttribute("aria-label") === "Connect to Home workstation",
  );
  expect(savedServer).toBeDefined();
  await act(() => Promise.resolve(savedServer!.click()));
  expect(
    vi
      .mocked(invoke)
      .mock.calls.find(
        ([command]) => command === "session_connect_profile",
      )?.[1],
  ).toMatchObject({
    profileId: profiles[0]!.id,
    secret: null,
  });
  expect(invoke).not.toHaveBeenCalledWith("session_connect", expect.anything());
  expect(host.querySelector("header")?.textContent).toContain(
    "workstation.example",
  );
  expect(host.querySelector('header [aria-pressed="true"]')?.textContent).toBe(
    "Terminal",
  );
});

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
    const button = [...host.querySelectorAll("button")].find(
      (element) =>
        element.getAttribute("aria-label") === label ||
        element.textContent === label,
    );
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
  const sendKey = () => {
    act(() => {
      host.querySelector('[aria-label="Terminal input"]')!.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "d",
          ctrlKey: true,
          bubbles: true,
        }),
      );
    });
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
  expect(sendKey()).toMatchObject({ sessionId: 2 });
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
  expect(sendKey()).toMatchObject({ sessionId: 1 });
  act(() =>
    channels
      .get(2)
      ?.onmessage({ type: "title", title: "Second shell updated" }),
  );
  expect(document.title).toBe("First shell — shitty");
  click("Sessions");
  click("Disconnect First shell");
  click("Second shell updated");
  expect(sendKey()).toMatchObject({ sessionId: 2 });
  expect(
    vi
      .mocked(invoke)
      .mock.calls.filter(([command]) => command === "session_disconnect"),
  ).toEqual([["session_disconnect", { sessionId: 1 }]]);
});
