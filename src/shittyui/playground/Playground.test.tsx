import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Playground } from "./Playground";

vi.mock("@tauri-apps/api/core", () => {
  throw new Error("Cannot load the native app");
});
let node: HTMLDivElement;
let root: Root;
const button = (name: string) =>
  [...node.querySelectorAll("button")].find((b) => b.textContent === name)!;
const click = (name: string) =>
  act(() => {
    button(name).click();
  });
const status = () => node.querySelector('[role="status"]')!.textContent;
const edit = (text: string) =>
  act(() => {
    const textarea = node.querySelector("textarea")!;
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value",
    )!.set!.call(textarea, text);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.useFakeTimers();
  node = document.createElement("div");
  root = createRoot(node);
  act(() => root.render(<Playground />));
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("plays, pauses, seeks and seals a read-only session", () => {
  expect(node.textContent).toContain("FAIL test/clock.test.ts");
  click("Reset");
  expect(status()).toContain("r0");
  expect(
    node.querySelector<HTMLButtonElement>("[data-feed-item='2'] button")
      ?.disabled,
  ).toBe(true);
  click("Play");
  act(() => {
    vi.advanceTimersByTime(1600);
  });
  expect(status()).toContain("r1");
  click("Pause");
  act(() => {
    vi.advanceTimersByTime(4000);
  });
  expect(status()).toContain("r1");
  click("Back");
  click("Play");
  for (let i = 0; i < 5; i++)
    act(() => {
      vi.advanceTimersByTime(1600);
    });
  expect(status()).toContain("exited · r4");
  expect(node.querySelectorAll("article")).toHaveLength(4);
  expect(node.textContent).toContain("37 passed");
  expect(button("Step").disabled).toBe(true);
  click("Replay");
  expect(status()).toContain("r0");
});

it("displays the last good revision and recovers with an authoritative snapshot", () => {
  click("Phone width");
  click("Light theme");
  expect(
    node.querySelector("[data-phone=true] [data-shittyui=light]"),
  ).toBeTruthy();
  click("Drop update");
  expect(status()).toContain("Needs snapshot · r0");
  expect(button("Step").disabled).toBe(true);
  click("Recover snapshot");
  expect(
    node.querySelector('[aria-label="Event JSON"]')!.textContent,
  ).toContain('"type": "snapshot"');
  expect(status()).toContain("Ready · r2");
  click("Step");
  expect(status()).toContain("r3");
});

it("keeps the previous session on invalid input and renders imported text literally", () => {
  click("Edit recording");
  edit("{");
  click("Load recording");
  expect(node.querySelector("[role=alert]")).toBeTruthy();
  expect(status()).toContain("r2");
  edit(
    JSON.stringify([
      {
        version: 1,
        type: "snapshot",
        session: "local",
        epoch: "one",
        feed: {
          version: 2,
          revision: 9,
          integration: "active",
          items: [
            {
              kind: "shellOutput",
              id: 12,
              output: ["<img src=example>"],
              outputTruncated: false,
            },
          ],
        },
      },
    ]),
  );
  click("Load recording");
  expect(status()).toContain("r9");
  expect(node.querySelector("article")?.textContent).toContain(
    "<img src=example>",
  );
  expect(node.querySelector("img")).toBeNull();
  expect(button("Play").disabled).toBe(true);
  expect(button("Drop update")).toBeUndefined();
  click("Edit recording");
  click("Restore example");
  expect(status()).toContain("r0");
});
