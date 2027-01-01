import { act } from "react";
import { createRoot } from "react-dom/client";
import { it, expect, vi } from "vitest";
import { parseResultPlugin, decodeShittyUiSnapshot } from "@shittyui/core";
import { ShittyUi, ToolReport } from "./index";
import commands from "../fixtures/commands.json";

const plugin = parseResultPlugin(
  JSON.stringify({
    version: 1,
    id: "counts",
    name: "Counts",
    input: "tsv",
    view: "bars",
    columns: [
      { key: 1, label: "Label" },
      { key: 0, label: "Count" },
    ],
  }),
);
const output = ["0\tzero", "5\t<img src=x>", "10\tmax"];
const snapshot = decodeShittyUiSnapshot({
  ...commands,
  items: [
    { ...commands.items[0], output },
    { ...commands.items[1], output, phase: "running", exitStatus: null },
  ],
});

function select(node: Element, id: string) {
  const view = node.querySelector("select")!;
  act(() => {
    view.value = id;
    view.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

it("shows only explicitly selected views on complete output and preserves original copy", () => {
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
  const copy = vi.fn();
  const render = (truncated = false) =>
    act(() =>
      root.render(
        <ShittyUi
          snapshot={{
            ...snapshot,
            items: snapshot.items.map((i) => ({
              ...i,
              outputTruncated: truncated,
            })),
          }}
          onCopy={copy}
          resultPlugins={[plugin]}
        />,
      ),
    );
  try {
    render();
    expect(node.querySelector("select")).toBeNull();
    const tools = node.querySelector<HTMLButtonElement>("[data-tools]")!;
    act(() => tools.click());
    expect(node.querySelectorAll("select")).toHaveLength(1);
    expect(node.querySelector("figure")).toBeNull();
    select(node, "counts");
    expect(
      [...node.querySelectorAll<HTMLElement>("[data-result-bar]")].map(
        (e) => e.style.width,
      ),
    ).toEqual(["0%", "50%", "100%"]);
    expect(node.querySelector("figure")?.textContent).toContain("<img src=x>");
    expect(node.querySelector("img")).toBeNull();
    expect(node.querySelectorAll("[data-output-line]")).toHaveLength(6);
    act(() =>
      [...node.querySelectorAll("button")]
        .find((button) => button.textContent === "Copy output")!
        .click(),
    );
    expect(copy).toHaveBeenCalledExactlyOnceWith(output.join("\n") + "\n");
    act(() => tools.click());
    expect(node.querySelector("figure")).not.toBeNull();
    render(true);
    expect(node.querySelector("figure")).toBeNull();
    expect(node.textContent).toContain("requires complete output");
    select(node, "");
    expect(node.querySelector("select")).toBeNull();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("keeps explicitly attributed tool results separate from diffs and permissions", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const node = document.createElement("div");
  const root = createRoot(node);
  const copy = vi.fn();
  try {
    act(() =>
      root.render(
        <ToolReport
          result={{
            kind: "result",
            callId: "one",
            text: output.join("\r\n") + "\r\n",
            failed: false,
            diff: "+change",
          }}
          copy={copy}
          resultPlugins={[plugin]}
        />,
      ),
    );
    act(() => node.querySelector("button")!.click());
    select(node, "counts");
    expect(node.querySelectorAll("[data-result-bar]")).toHaveLength(3);
    act(() =>
      [...node.querySelectorAll("button")]
        .find((b) => b.textContent === "Diff")!
        .click(),
    );
    expect(node.querySelector("select")).toBeNull();
    expect(copy).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
