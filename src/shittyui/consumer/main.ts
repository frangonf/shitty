import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { decodeShittyUiSnapshot, type ShittyUiSnapshot } from "@shittyui/core";
import commands from "@shittyui/core/fixtures/commands.json";
import { ShittyUi } from "@shittyui/react";
import { readerStyles } from "@shittyui/react/styles";

function mount(
  id: string,
  snapshot: ShittyUiSnapshot,
  initialTheme: "light" | "dark",
) {
  const host = document.getElementById(id)!;
  const button = host.closest("section")!.querySelector("button")!;
  const shadow = host.attachShadow({ mode: "open" });
  const root = createRoot(shadow);
  let theme = initialTheme;
  function render() {
    button.setAttribute("aria-pressed", String(theme === "dark"));
    root.render([
      h("style", { key: "styles" }, readerStyles),
      h(ShittyUi, { key: id, snapshot, theme }),
    ]);
  }
  button.addEventListener("click", () => {
    theme = theme === "dark" ? "light" : "dark";
    render();
  });
  render();
}

// Two independent snapshots. Never rewind a live attachment's history.
mount(
  "before",
  decodeShittyUiSnapshot({
    ...commands,
    revision: 2,
    items: commands.items.slice(0, 2),
  }),
  "light",
);
mount("after", decodeShittyUiSnapshot(commands), "dark");
