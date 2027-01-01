import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GuestMenu } from "./GuestMenu";

type Worker = {
  state: string;
  scriptURL: string;
  postMessage: (message: unknown, ports: MessagePort[]) => void;
} & EventTarget;

let root: Root;
let node: HTMLElement;
let copies: Set<string>;
let registration: {
  active: Worker | null;
  waiting: Worker | null;
  installing: Worker | null;
  unregister: () => Promise<boolean>;
} | null;
let register: ReturnType<typeof vi.fn<() => Promise<unknown>>>;

function worker(state: string, revision = "one"): Worker {
  return Object.assign(new EventTarget(), {
    state,
    scriptURL: location.origin + "/guest-cache.js",
    postMessage: (_: unknown, [port]: MessagePort[]) =>
      port!.postMessage(copies.has("shittyui-guest-" + revision)),
  });
}

function registered(state: "installing" | "activated") {
  const current = worker(state);
  registration = {
    active: state === "activated" ? current : null,
    waiting: null,
    installing: state === "installing" ? current : null,
    unregister: () => {
      registration = null;
      return Promise.resolve(true);
    },
  };
  return registration;
}

function finishDownload() {
  const current = registration!.installing!;
  registration!.active = current;
  registration!.installing = null;
  current.state = "activated";
  copies.add("shittyui-guest-one");
  current.dispatchEvent(new Event("statechange"));
}

const button = (name: string) =>
  [...node.querySelectorAll("button")].find(
    (item) =>
      item.textContent === name || item.getAttribute("aria-label") === name,
  );
// The worker answers through a message port, which takes a few turns.
const settled = () => new Promise((resolve) => setTimeout(resolve, 50));
const press = (name: string) =>
  act(async () => {
    button(name)!.click();
    await settled();
  });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  copies = new Set();
  registration = null;
  register = vi.fn();
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("caches", {
    keys: () => Promise.resolve([...copies]),
    delete: (name: string) => Promise.resolve(copies.delete(name)),
  });
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: {
      getRegistration: () => Promise.resolve(registration ?? undefined),
      register,
    },
  });
  // jsdom has no modal dialogs.
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value: () => {},
  });
  node = document.createElement("div");
  root = createRoot(node);
  act(() => root.render(<GuestMenu />));
});

afterEach(() => {
  act(() => root.unmount());
  Reflect.deleteProperty(navigator, "serviceWorker");
  vi.unstubAllGlobals();
});

it("never reports a revived worker without files as an offline copy", async () => {
  registered("activated");
  copies.add("shittyui-guest-one");
  await press("Guest settings");
  await press("Remove offline copy");
  expect(copies.size).toBe(0);

  // The removed worker still controls this tab. The browser revives it as
  // active and skips the install that would download the files.
  register.mockImplementation(() => Promise.resolve(registered("activated")));
  await press("Save for offline use");
  expect(button("Remove offline copy")).toBeUndefined();
  expect(button("Save for offline use")).toBeDefined();
  expect(node.querySelector('[role="alert"]')?.textContent).toContain("reload");
  expect(registration).toBeNull();
});

it("waits for a download that another page started", async () => {
  const pending = registered("installing");
  register.mockResolvedValue(pending);
  await press("Guest settings");
  expect(button("Save for offline use")).toBeDefined();
  await press("Save for offline use");
  expect(button("Checking…")).toBeDefined();
  await act(async () => {
    finishDownload();
    await settled();
  });
  expect(button("Remove offline copy")).toBeDefined();
});

it("does not count another worker's files as the active copy", async () => {
  registered("activated");
  copies.add("shittyui-guest-two");
  await press("Guest settings");
  expect(button("Save for offline use")).toBeDefined();
  expect(button("Remove offline copy")).toBeUndefined();
});

it("stops waiting when an older worker blocks the finished download", async () => {
  const current = registered("activated");
  await press("Guest settings");
  copies.add("shittyui-guest-two");
  current.waiting = worker("installed", "two");
  register.mockResolvedValue(current);
  await press("Save for offline use");
  expect(button("Checking…")).toBeDefined();
  await act(() => new Promise((resolve) => setTimeout(resolve, 2200)));
  expect(button("Save for offline use")).toBeDefined();
  expect(node.querySelector('[role="alert"]')?.textContent).toContain(
    "Close other guest tabs",
  );
  expect(registration).toBeNull();
});
