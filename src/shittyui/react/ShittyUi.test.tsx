import { act } from "react";
import { createRoot } from "react-dom/client";
import { it, expect, vi } from "vitest";
import { ShittyUi } from "./index";
import { decodeShittyUiSnapshot } from "@shittyui/core";
import commands from "../fixtures/commands.json?raw";

vi.mock("@tauri-apps/api/core", () => {
  throw new Error("Cannot depend on Tauri");
});
vi.mock("../../terminal/rendererFlags", () => {
  throw new Error("Cannot depend on application flags");
});

it("isolates themes, reading state and optional actions between viewers", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  const node = document.createElement("div");
  const root = createRoot(node);
  const snapshot = decodeShittyUiSnapshot(JSON.parse(commands));
  const onCopy = vi.fn();
  const onShare = vi.fn();
  try {
    act(() =>
      root.render(
        <>
          <ShittyUi theme="light" snapshot={snapshot} onShare={onShare} />
          <ShittyUi theme="dark" snapshot={snapshot} onCopy={onCopy} />
        </>,
      ),
    );
    const light = node.querySelector('[data-shittyui="light"]')!;
    const dark = node.querySelector('[data-shittyui="dark"]')!;
    const click = (view: Element, text: string) =>
      act(() => {
        [...view.querySelectorAll("button")]
          .find((b) => b.textContent === text)!
          .click();
      });
    expect(light.textContent).not.toContain("Copy command");
    const showActions = (view: Element) =>
      act(() =>
        view
          .querySelector<HTMLButtonElement>('[aria-label="Result actions"]')!
          .click(),
      );
    showActions(light);
    click(light, "Sharing");
    expect(light.textContent).toContain("Share result");
    expect(light.textContent).not.toContain("Copy line");
    expect(dark.textContent).not.toContain("Share result");
    showActions(dark);
    click(dark, "Copy command");
    expect(onCopy).toHaveBeenCalledOnce();
    click(light, "Search history");
    expect(light.querySelector("input[type=search]")).toBeTruthy();
    expect(dark.querySelector('[aria-label="Command history"]')).toBeNull();
    expect(document.documentElement.hasAttribute("data-shittyui")).toBe(false);
    expect(onShare).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
