import { act, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ShittyUiHandle } from "@shittyui/react";
import type { LiveJob } from "./liveJob";
import { LiveKeys, LiveScreen } from "./LiveScreen";

const graphics = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock("@potty/session", () => ({
  createGraphicsRenderer: graphics.create,
  keyEvent: (event: KeyboardEvent) => ({
    type: "key",
    action: "press",
    code: event.code,
    mods: event.ctrlKey ? 2 : 0,
  }),
}));
vi.mock("./screen", () => ({
  projectScreen: () => ({
    rows: [],
    cols: 80,
    mouseTracking: false,
  }),
}));
vi.mock("../../terminal/LiveVtSurface", () => ({
  TerminalGrid: () => <p>text screen</p>,
}));

let root: Root;
let node: HTMLElement;
let listener: (event: unknown) => void;
const send = vi.fn((_input: Record<string, unknown>) => true);
const job = {
  send,
  terminal: {
    commandId: "one",
    subscribe: (next: typeof listener) => {
      listener = next;
      return () => {};
    },
  },
} as unknown as LiveJob;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  send.mockClear();
  node = document.createElement("div");
  document.body.append(node);
  root = createRoot(node);
});
afterEach(() => {
  act(() => root.unmount());
  node.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function showScreen() {
  const reader = { current: document.createElement("div") };
  Object.defineProperties(reader.current, {
    clientWidth: { value: 800 },
    clientHeight: { value: 600 },
  });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 80, 18),
  );
  act(() =>
    root.render(
      <LiveScreen
        job={job}
        onEvent={() => {}}
        reader={reader}
        viewer={createRef<ShittyUiHandle>()}
        keys={createRef<HTMLTextAreaElement>()}
        wide={false}
      />,
    ),
  );
}

it("keeps the text screen when the browser has no canvas left for images", () => {
  graphics.create.mockImplementation(() => {
    throw new Error("Two separate image canvases are required");
  });
  showScreen();
  act(() =>
    listener({
      type: "snapshot",
      sequence: 1,
      snapshot: { cols: 80, rows: 24, graphics: {} },
    }),
  );
  expect(graphics.create).toHaveBeenCalled();
  expect(node.textContent).toContain("text screen");
});

it("measures again when only the display scale changes", () => {
  let media = new EventTarget();
  vi.stubGlobal("matchMedia", () => (media = new EventTarget()));
  vi.stubGlobal("devicePixelRatio", 1);
  showScreen();
  expect(send).toHaveBeenLastCalledWith(
    expect.objectContaining({ type: "resize", cellWidth: 8, cellHeight: 18 }),
  );
  for (const scale of [2, 3]) {
    vi.stubGlobal("devicePixelRatio", scale);
    act(() => void media.dispatchEvent(new Event("change")));
    expect(send).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: "resize",
        cellWidth: 8 * scale,
        cellHeight: 18 * scale,
      }),
    );
  }
});

it("releases held keys once when the terminal input loses focus", () => {
  act(() =>
    root.render(
      <LiveKeys
        job={job}
        classic={false}
        keys={createRef<HTMLTextAreaElement>()}
      />,
    ),
  );
  const input = node.querySelector("textarea")!;
  act(() => input.focus());
  const key = (type: string, code: string) =>
    act(
      () =>
        void input.dispatchEvent(
          new KeyboardEvent(type, { key: code, code, bubbles: true }),
        ),
    );
  key("keydown", "ShiftLeft");
  key("keydown", "ArrowUp");
  act(() => input.blur());
  key("keyup", "ArrowUp");
  act(() => void window.dispatchEvent(new Event("blur")));
  expect(
    send.mock.calls
      .map(([event]) => event)
      .filter((event) => event.type === "key")
      .map((event) => [event.action, event.code]),
  ).toEqual([
    ["press", "ShiftLeft"],
    ["press", "ArrowUp"],
    ["release", "ArrowUp"],
    ["release", "ShiftLeft"],
  ]);
  expect(send).toHaveBeenLastCalledWith({ type: "focus", focused: false });
});
