import { act } from "react";
import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import App from "./App";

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

async function connect() {
  await act(() => {
    host
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    return Promise.resolve();
  });
  expect(host.querySelector("form")).toBeNull();
}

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
