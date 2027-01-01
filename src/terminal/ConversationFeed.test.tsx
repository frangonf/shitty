/// <reference types="node" />

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from "vitest";

import {
  ConversationFeed,
  type ConversationFeedHandle,
} from "./ConversationFeed";
import type { LiveVtFrame } from "./LiveVtSurface";
import { deriveLiveVtModel } from "./liveVtModel";
import { RendererMetrics } from "./renderMetrics";
import {
  UI_SNAPSHOT_VERSION,
  type CommandItem,
  type ShittyUiSnapshot,
} from "@shittyui/core";
import { decodeSnapshot, demoSnapshot, type Snapshot } from "./snapshot";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

function loadPiSnapshot(): Snapshot {
  const bytes = readFileSync(
    resolve(process.cwd(), "test-fixtures/vt/pi-regular.snapshot-v1.bin"),
  );
  return decodeSnapshot(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  );
}

function commandItem(
  overrides: Partial<CommandItem> & Pick<CommandItem, "id" | "phase">,
): CommandItem {
  return {
    kind: "command",
    command: "git status",
    cursorOffset: null,
    output: [],
    workingDirectory: null,
    exitStatus: null,
    commandTruncated: false,
    outputTruncated: false,
    ...overrides,
  };
}

function snapshotWith(
  items: ShittyUiSnapshot["items"],
  revision = 1,
): ShittyUiSnapshot {
  return {
    version: UI_SNAPSHOT_VERSION,
    revision,
    integration: "active",
    items,
  };
}

interface Harness {
  root: Root;
  container: HTMLDivElement;
  feed: { current: ConversationFeedHandle | null };
  onFocusInput: Mock<() => void>;
  onReuseCommand: Mock<(command: string) => void>;
  onInsertCompletion: Mock<(candidate: string) => void>;
  onCopy: Mock<(text: string) => void>;
  onRefreshRegion: Mock | undefined;
  liveVtFrame: LiveVtFrame | null;
  rendererMetrics: RendererMetrics;
}

let harness: Harness | null = null;
let scrollIntoView: Mock<
  (arg?: boolean | ScrollIntoViewOptions) => void
> | null = null;
let resizeFeed: (() => void) | null = null;

function renderFeed(
  snapshot: ShittyUiSnapshot | null,
  terminalSnapshot: Snapshot | null = null,
  onRefreshRegion?: Mock,
): Harness {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const feed = createRef<ConversationFeedHandle>();
  const onFocusInput = vi.fn<() => void>();
  const onReuseCommand = vi.fn<(command: string) => void>();
  const onInsertCompletion = vi.fn<(candidate: string) => void>();
  const onCopy = vi.fn<(text: string) => void>();
  const rendererMetrics = new RendererMetrics();
  const liveVtFrame = terminalSnapshot
    ? {
        model: rendererMetrics.measure("derive", () =>
          deriveLiveVtModel(terminalSnapshot),
        ),
        fullModel: rendererMetrics.measure("derive", () =>
          deriveLiveVtModel(terminalSnapshot, { fullScreen: true }),
        ),
        readyAt: performance.now(),
      }
    : null;
  act(() => {
    root.render(
      <ConversationFeed
        ref={feed}
        snapshot={snapshot}
        liveVtFrame={liveVtFrame}
        cellWidth={10}
        cellHeight={20}
        rendererMetrics={rendererMetrics}
        onFocusInput={onFocusInput}
        onReuseCommand={onReuseCommand}
        onInsertCompletion={onInsertCompletion}
        onCopy={onCopy}
        onRefreshRegion={onRefreshRegion}
      />,
    );
  });
  harness = {
    root,
    container,
    feed,
    onFocusInput,
    onReuseCommand,
    onInsertCompletion,
    onCopy,
    onRefreshRegion,
    liveVtFrame,
    rendererMetrics,
  };
  return harness;
}

function rerender(snapshot: ShittyUiSnapshot | null, presented = true): void {
  const current = harness;
  if (!current) throw new Error("render the feed first");
  act(() => {
    current.root.render(
      <ConversationFeed
        ref={current.feed}
        presented={presented}
        snapshot={snapshot}
        liveVtFrame={current.liveVtFrame}
        cellWidth={10}
        cellHeight={20}
        rendererMetrics={current.rendererMetrics}
        onFocusInput={current.onFocusInput}
        onReuseCommand={current.onReuseCommand}
        onInsertCompletion={current.onInsertCompletion}
        onCopy={current.onCopy}
        onRefreshRegion={current.onRefreshRegion}
      />,
    );
  });
}

function touchEvent(
  type: string,
  init: { x?: number; y?: number; at?: number } = {},
): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "pointerType", { value: "touch" });
  Object.defineProperty(event, "clientX", { value: init.x ?? 0 });
  Object.defineProperty(event, "clientY", { value: init.y ?? 0 });
  Object.defineProperty(event, "timeStamp", { value: init.at ?? 0 });
  return event;
}

function tap(node: Element | null): void {
  act(() => {
    node?.dispatchEvent(touchEvent("pointerdown", { x: 10, y: 10, at: 100 }));
    node?.dispatchEvent(touchEvent("pointerup", { x: 11, y: 11, at: 160 }));
    node?.dispatchEvent(touchEvent("click", { x: 11, y: 11, at: 160 }));
  });
}

function scrollContainer(): HTMLDivElement {
  const node = harness?.container.querySelector<HTMLDivElement>(
    '[aria-label="ShittyUI conversation"]',
  );
  if (!node) throw new Error("feed scroll container missing");
  return node;
}

function setScrollMetrics(
  node: HTMLElement,
  metrics: { scrollHeight: number; clientHeight: number },
): void {
  Object.defineProperty(node, "scrollHeight", {
    configurable: true,
    value: metrics.scrollHeight,
  });
  Object.defineProperty(node, "clientHeight", {
    configurable: true,
    value: metrics.clientHeight,
  });
}

function scrollTo(node: HTMLElement, scrollTop: number): void {
  node.scrollTop = scrollTop;
  act(() => {
    node.dispatchEvent(new Event("scroll"));
  });
}

function buttonByLabel(label: string): HTMLButtonElement {
  const button = harness?.container.querySelector<HTMLButtonElement>(
    `button[aria-label="${label}"]`,
  );
  if (!button) throw new Error(`button ${label} missing`);
  return button;
}

function click(button: HTMLElement): void {
  act(() => {
    button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

function fill(input: HTMLInputElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("ShittyUI conversation feed", () => {
  beforeEach(() => {
    window.localStorage.removeItem("shitty:renderer:pagedResults");
    window.localStorage.removeItem("shitty:renderer:legacyCursorlessGrid");
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      callback(0);
      return 0;
    });
    scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: ResizeObserverCallback) {
          resizeFeed = () => callback([], this as unknown as ResizeObserver);
        }
        observe(): void {}
        disconnect(): void {}
      },
    );
  });

  afterEach(() => {
    window.localStorage.removeItem("shitty:renderer:pagedResults");
    window.localStorage.removeItem("shitty:renderer:legacyLiveLayout");
    const current = harness;
    harness = null;
    resizeFeed = null;
    if (current) {
      act(() => current.root.unmount());
      current.container.remove();
    }
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("renders editing, running, completed and shell output items in order", () => {
    renderFeed(
      snapshotWith([
        {
          kind: "shellOutput",
          id: 1,
          output: ["Welcome to Ubuntu"],
          outputTruncated: false,
        },
        commandItem({
          id: 2,
          phase: "completed",
          command: "ls",
          output: ["file.txt"],
          exitStatus: 0,
          workingDirectory: "$HOME",
        }),
        commandItem({
          id: 3,
          phase: "running",
          command: "seq 1 3",
          output: ["1", "2"],
        }),
        commandItem({ id: 4, phase: "editing", command: "git status" }),
      ]),
    );

    const cards = harness!.container.querySelectorAll("[data-feed-item]");
    expect(
      Array.from(cards).map((card) => card.getAttribute("data-feed-item")),
    ).toEqual(["1", "2", "3", "4"]);
    const markup = harness!.container.innerHTML;
    expect(markup).toContain("Welcome to Ubuntu");
    expect(markup).toContain("exit 0");
    expect(markup).toContain("running");
    expect(markup).toContain("git status");
  });

  it("keeps every running row in the same grid, including rows above the cursor", () => {
    renderFeed(
      snapshotWith([
        commandItem({
          id: 3,
          phase: "running",
          command: "pi --tui-mode regular",
          output: [
            "Pi regular",
            "assistant: ready",
            "tool: tests passed",
            "wide: 界",
            "> draft text",
            "status: working",
            "earlier-7",
          ],
        }),
      ]),
      loadPiSnapshot(),
    );

    const live = harness!.container.querySelector(
      '[aria-label="Live primary-screen terminal"]',
    );
    expect(live).not.toBeNull();
    expect(live?.textContent).toContain("Pi regular");
    expect(harness!.container.textContent?.match(/Pi regular/g)).toHaveLength(
      1,
    );
    expect(live?.textContent).toContain("> draft text");
    expect(live?.textContent).toContain("status: working");
    expect(harness!.container.textContent).toContain("Pi regular");
    expect(harness!.container.textContent).toContain("assistant: ready");
    expect(harness!.container.textContent).not.toContain("obsolete");

    tap(live);
    expect(harness!.onFocusInput).toHaveBeenCalledOnce();
  });

  it("pauses following when the live terminal grid is touched", () => {
    renderFeed(
      snapshotWith([
        commandItem({
          id: 3,
          phase: "running",
          command: "pi --tui-mode regular",
          output: ["Pi regular"],
        }),
      ]),
      loadPiSnapshot(),
    );
    const node = scrollContainer();
    setScrollMetrics(node, { scrollHeight: 1000, clientHeight: 300 });
    const surface = harness!.container.querySelector(
      '[aria-label="Live terminal output"]',
    );

    act(() => {
      surface?.dispatchEvent(
        touchEvent("pointerdown", { x: 10, y: 10, at: 100 }),
      );
    });

    expect(buttonByLabel("Jump to latest")).toBeTruthy();
  });

  it("reports the visible live row for cursor-only and text updates", async () => {
    const report = vi.fn();
    const ui = snapshotWith([commandItem({ id: 3, phase: "running" })]);
    const current = renderFeed(ui, loadPiSnapshot(), report);
    const row = current.container
      .querySelector("[data-vt-cursor]")!
      .closest<HTMLElement>("[data-vt-row]")!;
    expect(row.style.display).toBe("grid");
    vi.spyOn(scrollContainer(), "getBoundingClientRect").mockReturnValue(
      new DOMRect(10, 0, 300, 240),
    );
    vi.spyOn(row, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 40, 320, 20),
    );
    const frame = current.liveVtFrame!;
    const cursor = frame.fullModel.cursor!;
    current.liveVtFrame = {
      ...frame,
      fullModel: {
        ...frame.fullModel,
        cursor: { ...cursor, col: cursor.col + 1 },
      },
    };
    rerender(ui);
    await Promise.resolve();
    const bounds = { left: 10, top: 40, right: 310, bottom: 60 };
    expect(report).toHaveBeenCalledExactlyOnceWith(bounds);

    report.mockClear();
    row.querySelector("[data-vt-run]")!.textContent = "changed";
    await Promise.resolve();
    expect(report).toHaveBeenCalledExactlyOnceWith(bounds);
  });

  it("offers pages only for completed output when explicitly enabled and closes on eviction", () => {
    const item = commandItem({
      id: 8,
      phase: "completed",
      output: ["first", "", "東京"],
      outputTruncated: true,
    });
    const ui = snapshotWith([
      item,
      commandItem({ id: 9, phase: "running", output: ["live"] }),
    ]);
    const { container } = renderFeed(ui);
    click(buttonByLabel("Result actions"));
    expect(container.textContent).not.toContain("Read pages");
    const present = (snapshot: ShittyUiSnapshot) =>
      act(() =>
        harness!.root.render(
          <ConversationFeed
            pagedResults
            snapshot={snapshot}
            liveVtFrame={null}
            cellWidth={10}
            cellHeight={20}
            rendererMetrics={harness!.rendererMetrics}
          />,
        ),
      );
    present(ui);
    const button = [...container.querySelectorAll("button")].find(
      (b) => b.textContent === "Read pages",
    )!;
    click(button);
    const dialog = container.querySelector('[aria-label="Paged result"]')!;
    expect(dialog.querySelectorAll("[data-paper-line]")).toHaveLength(3);
    expect(dialog.textContent).toContain("Output truncated");
    expect(dialog.textContent).not.toContain("live");
    expect(scrollContainer().hasAttribute("inert")).toBe(true);
    present(snapshotWith([ui.items[1]!], 2));
    expect(container.querySelector("[data-paper-page]")).toBeNull();
    expect(scrollContainer().hasAttribute("inert")).toBe(false);
    expect(container.textContent).not.toContain("東京");
    const notice = () => container.querySelector('[role="status"]');
    expect(notice()?.textContent).toContain("no longer available");
    // The button that opened the reader is gone too. Keep focus in the feed.
    expect(document.activeElement).toBe(scrollContainer());
    click(notice()!.querySelector("button")!);
    expect(notice()).toBeNull();
  });

  it("forgets the page button when a result disappears before its reader opens", () => {
    const item = commandItem({ id: 8, phase: "completed", output: ["first"] });
    const { container } = renderFeed(snapshotWith([item]));
    const present = (snapshot: ShittyUiSnapshot, presented = true) =>
      harness!.root.render(
        <ConversationFeed
          pagedResults
          presented={presented}
          snapshot={snapshot}
          liveVtFrame={null}
          cellWidth={10}
          cellHeight={20}
          rendererMetrics={harness!.rendererMetrics}
        />,
      );
    act(() => present(snapshotWith([item])));
    click(buttonByLabel("Result actions"));
    const button = [...container.querySelectorAll("button")].find(
      (b) => b.textContent === "Read pages",
    )!;
    const empty = commandItem({ id: 8, phase: "completed", output: [] });
    act(() => {
      button.click();
      present(snapshotWith([empty], 2));
    });
    expect(container.querySelector("[data-paper-page]")).toBeNull();
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    act(() => present(snapshotWith([empty], 2), false));
    act(() => present(snapshotWith([empty], 2)));
    expect(focus).not.toHaveBeenCalled();
    focus.mockRestore();
  });

  it("refreshes each paper page once, ignores covered changes and returns focus on Back", async () => {
    window.localStorage.setItem("shitty:renderer:pagedResults", "1");
    const report = vi.fn();
    const item = commandItem({
      id: 1,
      phase: "completed",
      output: ["one", "two", "three"],
    });
    const ui = snapshotWith([item]);
    const { container } = renderFeed(ui, null, report);
    click(buttonByLabel("Result actions"));
    const trigger = [...container.querySelectorAll("button")].find(
      (b) => b.textContent === "Read pages",
    )!;
    click(trigger);
    const dialog = container.querySelector<HTMLElement>("[data-paper-page]")!;
    const body = dialog.querySelector<HTMLElement>('[role="document"]')!;
    Object.defineProperties(body, {
      clientWidth: { value: 300 },
      scrollWidth: { value: 900 },
      clientHeight: { value: 420 },
    });
    const rect = new DOMRect(10, 20, 320, 540);
    vi.spyOn(dialog, "getBoundingClientRect").mockReturnValue(rect);
    act(() => resizeFeed!());
    await Promise.resolve();
    expect(document.activeElement).toBe(dialog);
    expect(dialog.textContent).toContain("1 / 3");
    expect(report).toHaveBeenLastCalledWith(rect);
    report.mockClear();
    click(buttonByLabel("Next page"));
    await Promise.resolve();
    expect(body.scrollLeft).toBe(300);
    expect(report).toHaveBeenCalledExactlyOnceWith(rect);
    report.mockClear();
    const next = snapshotWith(
      [item, commandItem({ id: 2, phase: "running", output: ["unseen"] })],
      2,
    );
    rerender(next);
    await Promise.resolve();
    expect(report).not.toHaveBeenCalled();
    const press = (key: string) =>
      act(() => {
        dialog.dispatchEvent(
          new KeyboardEvent("keydown", { bubbles: true, key }),
        );
      });
    press("End");
    expect(buttonByLabel("Next page").getAttribute("aria-disabled")).toBe(
      "true",
    );
    press("Home");
    expect(body.scrollLeft).toBe(0);
    press("ArrowRight");
    expect(body.scrollLeft).toBe(300);
    const back = () => {
      const event = new Event("shitty:back", { cancelable: true });
      act(() => {
        window.dispatchEvent(event);
      });
      return event.defaultPrevented;
    };
    rerender(next, false);
    expect(back()).toBe(false);
    rerender(next, true);
    expect(back()).toBe(true);
    expect(document.activeElement).toBe(trigger);
    expect(container.querySelector("[data-paper-page]")).toBeNull();
    expect(buttonByLabel("Jump to latest").textContent).toBe("New output");
  });

  it("still supports cursorless reflow with the legacy layout enabled", () => {
    window.localStorage.setItem("shitty:renderer:legacyLiveLayout", "1");
    const snapshot = loadPiSnapshot();
    Object.defineProperty(snapshot, "cursorVisible", { value: false });
    renderFeed(
      snapshotWith([
        commandItem({
          id: 3,
          phase: "running",
          command: "pi --tui-mode regular",
          output: [
            "Pi regular",
            "assistant: ready",
            "tool: tests passed",
            "earlier-7",
          ],
        }),
      ]),
      snapshot,
    );

    expect(
      harness!.container.querySelector(
        '[aria-label="Live primary-screen terminal"]',
      ),
    ).toBeNull();
    const reflow = harness!.container.querySelector("[data-vt-reflow]");
    expect(reflow).not.toBeNull();
    expect((reflow as HTMLElement).style.lineHeight).toBe("20px");
    expect(reflow?.textContent).toContain("Pi regular");
    expect(reflow?.textContent).toContain("tool: tests passed");
  });

  it("keeps the whole rigid grid by default when the cursor is hidden", () => {
    const snapshot = loadPiSnapshot();
    Object.defineProperty(snapshot, "cursorVisible", { value: false });
    renderFeed(
      snapshotWith([
        commandItem({
          id: 3,
          phase: "running",
          command: "pi --tui-mode regular",
          output: ["Pi regular", "assistant: ready"],
        }),
      ]),
      snapshot,
    );

    expect(
      harness!.container.querySelector(
        '[aria-label="Live primary-screen terminal"]',
      ),
    ).not.toBeNull();
    expect(harness!.container.querySelector("[data-vt-reflow]")).toBeNull();
    expect(harness!.container.querySelectorAll("[data-vt-row]")).toHaveLength(
      snapshot.rows,
    );
  });

  it("fills the feed viewport with the running command card", () => {
    renderFeed(
      snapshotWith([
        commandItem({
          id: 3,
          phase: "running",
          command: "pi --tui-mode regular",
          output: ["streaming"],
        }),
      ]),
      demoSnapshot(),
    );

    const article = harness!.container.querySelector('[data-feed-item="3"]');
    expect(article?.getAttribute("data-live-fill")).toBe("");
    expect(article?.className).toContain("flex-1");
    expect(article?.className).toContain("-mx-2");
    expect(article?.className).toContain("-mb-2");
    expect(
      harness!.container.querySelector(
        '[aria-label="ShittyUI conversation"] > div',
      )?.className,
    ).toContain("min-h-full");
  });

  it("keeps completed command output reflowable after the live surface closes", () => {
    renderFeed(
      snapshotWith([
        commandItem({
          id: 3,
          phase: "completed",
          command: "pi --tui-mode regular",
          output: ["completed result"],
          exitStatus: 0,
        }),
      ]),
      demoSnapshot(),
    );

    expect(
      harness!.container.querySelector(
        '[aria-label="Live primary-screen terminal"]',
      ),
    ).toBeNull();
    expect(harness!.container.textContent).toContain("completed result");
  });

  it("shows a connecting placeholder until the first integrated prompt", () => {
    renderFeed({
      version: UI_SNAPSHOT_VERSION,
      revision: 0,
      integration: "pending",
      items: [],
    });

    expect(harness!.container.textContent).toContain("Connecting to shell…");
  });

  it("tapping the composer focuses the hidden terminal input and follows", () => {
    renderFeed(
      snapshotWith([commandItem({ id: 7, phase: "editing", command: "ls" })]),
    );
    setScrollMetrics(scrollContainer(), {
      scrollHeight: 1000,
      clientHeight: 300,
    });

    click(buttonByLabel("Focus the live shell prompt"));

    expect(harness!.onFocusInput).toHaveBeenCalledTimes(1);
  });

  it("mirrors the live prompt without a second send control", () => {
    renderFeed(
      snapshotWith([
        commandItem({
          id: 7,
          phase: "editing",
          command: "echo one\necho two",
          cursorOffset: 17,
        }),
      ]),
    );

    // The docked composer owns the only Run action; the transcript keeps the
    // buffer as a passive anchor for focus, scrolling and completions.
    expect(
      harness!.container.querySelector('button[aria-label="Run command"]'),
    ).toBeNull();
    const card = harness!.container.querySelector('[data-feed-item="7"]');
    expect(card?.className).toContain("scroll-mb-16");
    const prompt = buttonByLabel("Focus the live shell prompt");
    act(() => {
      prompt.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(harness!.onFocusInput).toHaveBeenCalledOnce();
  });

  it("renders the editing caret before a dimmed suggestion suffix", () => {
    renderFeed(
      snapshotWith([
        commandItem({
          id: 7,
          phase: "editing",
          command: "pwd",
          cursorOffset: 1,
        }),
      ]),
    );

    expect(
      harness!.container.querySelector("[data-composer-before-cursor]")
        ?.textContent,
    ).toBe("p");
    expect(
      harness!.container.querySelector("[data-composer-cursor]"),
    ).not.toBeNull();
    const suggestion = harness!.container.querySelector(
      "[data-composer-suggestion]",
    );
    expect(suggestion?.textContent).toBe("wd");
    expect(suggestion?.className).toContain("text-zinc-500");
  });

  it("renders tab completion rows below the cursor without merging them into the suffix", () => {
    renderFeed(
      snapshotWith([
        commandItem({
          id: 7,
          phase: "editing",
          command: "cat ",
          cursorOffset: 4,
          output: ["alpha.txt  beta.txt", "gamma.txt"],
        }),
      ]),
    );

    const cursor = harness!.container.querySelector("[data-composer-cursor]");
    const completion = harness!.container.querySelector(
      "[data-editing-completion]",
    );
    expect(
      Array.from(completion?.querySelectorAll("button") ?? []).map(
        (button) => button.textContent,
      ),
    ).toEqual(["alpha.txt", "beta.txt", "gamma.txt"]);
    expect(cursor?.compareDocumentPosition(completion!) ?? 0).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(
      harness!.container.querySelector("[data-composer-suggestion]")
        ?.textContent,
    ).toBe("");
  });

  it("inserts a tapped completion choice without focusing or executing", () => {
    renderFeed(
      snapshotWith([
        commandItem({
          id: 7,
          phase: "editing",
          command: "cat f",
          cursorOffset: 5,
          output: ["file1      file2  folder3/"],
        }),
      ]),
    );

    const option = buttonByLabel("Insert completion file2");
    const mouseDown = new MouseEvent("mousedown", {
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      option.dispatchEvent(mouseDown);
      option.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(mouseDown.defaultPrevented).toBe(true);
    expect(harness!.onInsertCompletion).toHaveBeenCalledWith("file2");
    expect(harness!.onFocusInput).not.toHaveBeenCalled();
  });

  it("pins the cursor line to the top when completion choices appear", () => {
    renderFeed(
      snapshotWith([
        commandItem({
          id: 7,
          phase: "editing",
          command: "cat ",
          cursorOffset: 4,
          output: ["alpha.txt  beta.txt", "gamma.txt"],
        }),
      ]),
    );

    expect(scrollIntoView).toHaveBeenCalledWith({
      block: "start",
      inline: "nearest",
    });
  });

  it("focuses the composer instead of running when its dimmed suffix is tapped", () => {
    renderFeed(
      snapshotWith([
        commandItem({
          id: 7,
          phase: "editing",
          command: "pwd",
          cursorOffset: 1,
        }),
      ]),
    );

    const suggestion = harness!.container.querySelector<HTMLElement>(
      "[data-composer-suggestion]",
    );
    if (!suggestion) throw new Error("suggestion missing");
    click(suggestion);

    expect(harness!.onFocusInput).toHaveBeenCalledOnce();
  });

  it("keeps the authored buffer separate from a dimmed suggestion", () => {
    renderFeed(
      snapshotWith([
        commandItem({
          id: 7,
          phase: "editing",
          command: "pwd",
          cursorOffset: 1,
        }),
      ]),
    );

    const prompt = buttonByLabel("Focus the live shell prompt");
    expect(
      prompt.querySelector("[data-composer-before-cursor]")?.textContent,
    ).toBe("p");
    expect(
      prompt.querySelector("[data-composer-suggestion]")?.textContent,
    ).toBe("wd");
  });

  it("keeps the composer anchored when completion choices disappear", () => {
    renderFeed(
      snapshotWith([
        commandItem({
          id: 7,
          phase: "editing",
          command: "cat ",
          cursorOffset: 4,
          output: ["alpha.txt  beta.txt"],
        }),
      ]),
    );
    scrollIntoView?.mockClear();

    rerender(
      snapshotWith(
        [
          commandItem({
            id: 7,
            phase: "editing",
            command: "cat",
            cursorOffset: 3,
          }),
        ],
        2,
      ),
    );

    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("offers copy-only references and individual logical lines on timed results", () => {
    const line = "Details https://example.test/a, ./file javascript:alert(1)";
    const { container, onCopy } = renderFeed(
      snapshotWith([
        commandItem({
          id: 1,
          phase: "completed",
          output: [line, "./file"],
          durationMs: 2100,
        }),
      ]),
    );
    const button = (name: string) =>
      [...container.querySelectorAll("button")].find(
        (b) => b.textContent === name,
      )!;
    expect(container.textContent).toContain("2.1 s");
    click(buttonByLabel("Result actions"));
    click(button("Lines & links"));
    click(button("Copy line"));
    expect(onCopy).toHaveBeenLastCalledWith(line);
    click(button("https://example.test/a"));
    expect(onCopy).toHaveBeenLastCalledWith("https://example.test/a");
    expect(button("javascript:alert(1)")).toBeUndefined();
    expect(container.querySelector("a")).toBeNull();
    click(button("./file"));
    expect(onCopy).toHaveBeenLastCalledWith("./file");
  });

  it("copies inclusive ranges in logical order and rejects inverted or missing lines", () => {
    const { container, onCopy } = renderFeed(
      snapshotWith([
        commandItem({
          id: 1,
          phase: "completed",
          output: ["first", "界", "", "🚀"],
        }),
      ]),
    );
    const button = (text: string) =>
      [...container.querySelectorAll("button")].find(
        (b) => b.textContent === text,
      )!;
    click(buttonByLabel("Result actions"));
    click(button("Lines & links"));
    const [from, through] =
      container.querySelectorAll<HTMLInputElement>("input[type=number]");
    fill(from!, "2");
    fill(through!, "4");
    click(button("Copy lines"));
    expect(onCopy).toHaveBeenCalledExactlyOnceWith("界\n\n🚀");
    fill(through!, "1");
    expect(button("Copy line").disabled).toBe(true);
    fill(through!, "5");
    expect(button("Copy lines").disabled).toBe(true);
    fill(through!, "2.5");
    expect(button("Copy lines").disabled).toBe(true);
    fill(through!, "");
    click(button("Copy line"));
    expect(onCopy).toHaveBeenLastCalledWith("界");
    click(button("Wrap lines"));
    const line = container.querySelector("[data-output-line]")!;
    expect(line.classList.contains("whitespace-pre")).toBe(true);
    click(button("Wrap lines"));
    expect(line.classList.contains("wrap-anywhere")).toBe(true);
  });

  it("jumps to any matching line, remembers search and expires the pinned shortcut", () => {
    const { container } = renderFeed(
      snapshotWith([
        commandItem({
          id: 5,
          phase: "completed",
          output: Array.from({ length: 44 }, (_, i) => "row " + i),
        }),
      ]),
    );
    const button = (text: string) =>
      [...container.querySelectorAll("button")].find(
        (b) => b.textContent === text,
      )!;
    click(button("Search history"));
    fill(container.querySelector("input[type=search]")!, "ROW");
    click(buttonByLabel("Pin result"));
    click(button("44 matching lines"));
    expect(button("Line 14row 13")).toBeUndefined();
    click(button("Next"));
    click(button("Line 14row 13"));
    expect(
      container
        .querySelector('[aria-current="location"]')
        ?.getAttribute("data-output-line"),
    ).toBe("13");
    click(button("Search history"));
    expect(
      container.querySelector<HTMLInputElement>("input[type=search]")!.value,
    ).toBe("ROW");
    click(button("Close"));
    click(button("Pinned · 1"));
    expect(
      container.querySelector<HTMLInputElement>("input[type=search]")!.value,
    ).toBe("");
    expect(button("pinned").getAttribute("aria-pressed")).toBe("true");
    click(button("Close"));
    rerender(snapshotWith([commandItem({ id: 6, phase: "completed" })], 2));
    expect(button("Pinned · 1")).toBeUndefined();
  });

  it("leaves back and scrolling to the grid, then restores history with unread changes", () => {
    const item = commandItem({ id: 1, phase: "completed", output: ["kept"] });
    const { feed, container } = renderFeed(snapshotWith([item]));
    act(() => feed.current!.openHistory());
    const next = snapshotWith(
      [item, commandItem({ id: 2, phase: "running" })],
      2,
    );
    rerender(next, false);
    expect(
      container.querySelector("[data-shittyui]")!.hasAttribute("inert"),
    ).toBe(true);
    const back = () => {
      const event = new Event("shitty:back", { cancelable: true });
      act(() => {
        window.dispatchEvent(event);
      });
      return event.defaultPrevented;
    };
    expect(back()).toBe(false);
    scrollTo(scrollContainer(), 0);
    rerender(next, true);
    expect(
      container.querySelector('[aria-label="Command history"]'),
    ).not.toBeNull();
    expect(back()).toBe(true);
    expect(
      container.querySelector('[aria-label="Command history"]'),
    ).toBeNull();
    expect(buttonByLabel("Jump to latest").textContent).toBe("New output");
  });

  it("copies command, output and complete result through the deterministic formatters", () => {
    renderFeed(
      snapshotWith([
        commandItem({
          id: 2,
          phase: "completed",
          command: "printf 'a\nb'",
          output: ["a", "", "b"],
          exitStatus: 0,
        }),
      ]),
    );

    expect(harness!.container.textContent).not.toContain("Copy command");
    click(buttonByLabel("Result actions"));
    click(
      Array.from(harness!.container.querySelectorAll("button")).find(
        (button) => button.textContent === "Copy command",
      )!,
    );
    expect(harness!.onCopy).toHaveBeenLastCalledWith("printf 'a\nb'");

    click(
      Array.from(harness!.container.querySelectorAll("button")).find(
        (button) => button.textContent === "Copy output",
      )!,
    );
    expect(harness!.onCopy).toHaveBeenLastCalledWith("a\n\nb\n");

    click(
      Array.from(harness!.container.querySelectorAll("button")).find(
        (button) => button.textContent === "Copy result",
      )!,
    );
    expect(harness!.onCopy).toHaveBeenLastCalledWith("printf 'a\nb'\na\n\nb\n");
  });

  it("collapses and expands completed output", () => {
    renderFeed(
      snapshotWith([
        commandItem({
          id: 2,
          phase: "completed",
          output: ["line one"],
          exitStatus: 0,
        }),
      ]),
    );
    expect(harness!.container.textContent).toContain("line one");

    click(buttonByLabel("Collapse output"));

    expect(harness!.container.textContent).not.toContain("line one");
    expect(harness!.container.textContent).toContain("1 output lines hidden");

    click(buttonByLabel("Expand output"));

    expect(harness!.container.textContent).toContain("line one");
  });

  it("starts long shell output collapsed", () => {
    renderFeed(
      snapshotWith([
        {
          kind: "shellOutput",
          id: 1,
          output: Array.from({ length: 20 }, (_, index) => `motd ${index}`),
          outputTruncated: false,
        },
      ]),
    );

    expect(harness!.container.textContent).not.toContain("motd 0");
    expect(harness!.container.textContent).toContain("20 output lines hidden");

    click(buttonByLabel("Expand shell output"));

    expect(harness!.container.textContent).toContain("motd 0");
  });

  it("reuses a completed command without executing it", () => {
    renderFeed(
      snapshotWith([
        commandItem({
          id: 2,
          phase: "completed",
          command: "git log --oneline",
          exitStatus: 0,
        }),
        commandItem({ id: 3, phase: "editing", command: "" }),
      ]),
    );

    click(buttonByLabel("Edit command at the live prompt"));

    expect(harness!.onReuseCommand).toHaveBeenCalledWith("git log --oneline");
    expect(harness!.onFocusInput).not.toHaveBeenCalled();
  });

  it.each([
    { reason: "a line feed", command: "echo first\necho second" },
    { reason: "a carriage return", command: "echo first\recho second" },
    { reason: "truncation", command: "echo first…", commandTruncated: true },
  ])(
    "offers copy but not reuse for $reason",
    ({ command, commandTruncated = false }) => {
      const { container, onCopy } = renderFeed(
        snapshotWith([
          commandItem({
            id: 2,
            phase: "completed",
            command,
            commandTruncated,
            exitStatus: 0,
          }),
          commandItem({ id: 3, phase: "editing", command: "draft" }),
        ]),
      );
      expect(
        container.querySelector(
          'button[aria-label="Edit command at the live prompt"]',
        ),
      ).toBeNull();

      click(buttonByLabel("Result actions"));
      click(
        Array.from(container.querySelectorAll("button")).find(
          (button) => button.textContent === "Copy command",
        )!,
      );
      expect(onCopy).toHaveBeenCalledWith(command);
    },
  );

  it("does not offer reuse while a command is running", () => {
    renderFeed(
      snapshotWith([
        commandItem({
          id: 2,
          phase: "completed",
          command: "git log --oneline",
          exitStatus: 0,
        }),
        commandItem({ id: 3, phase: "running", command: "sleep 10" }),
      ]),
    );

    expect(
      harness!.container.querySelector(
        'button[aria-label="Edit command at the live prompt"]',
      ),
    ).toBeNull();
  });

  it("stays live when completion rows extend below a visible cursor", () => {
    renderFeed(
      snapshotWith([
        commandItem({
          id: 7,
          phase: "editing",
          command: "cat ",
          cursorOffset: 4,
          output: ["alpha.txt", "beta.txt"],
        }),
      ]),
    );
    const node = scrollContainer();
    setScrollMetrics(node, { scrollHeight: 1000, clientHeight: 300 });

    scrollTo(node, 0);

    expect(
      harness!.container.querySelector('button[aria-label="Jump to latest"]'),
    ).toBeNull();
  });

  it("enters inspection when the live cursor is scrolled out of view", () => {
    renderFeed(
      snapshotWith([
        commandItem({
          id: 7,
          phase: "editing",
          command: "cat ",
          cursorOffset: 4,
          output: ["alpha.txt", "beta.txt"],
        }),
      ]),
    );
    const node = scrollContainer();
    vi.spyOn(node, "getBoundingClientRect").mockReturnValue({
      top: 0,
      bottom: 300,
    } as DOMRect);
    const cursor = harness!.container.querySelector("[data-composer-cursor]");
    vi.spyOn(cursor!, "getBoundingClientRect").mockReturnValue({
      top: -20,
      bottom: -5,
    } as DOMRect);

    act(() => {
      node.dispatchEvent(new Event("scroll"));
    });

    expect(buttonByLabel("Jump to latest")).toBeTruthy();
  });

  it("keeps the live cursor visible when the viewport resizes", () => {
    renderFeed(
      snapshotWith([commandItem({ id: 7, phase: "editing", command: "ls" })]),
    );
    const node = scrollContainer();
    setScrollMetrics(node, { scrollHeight: 1000, clientHeight: 300 });
    vi.spyOn(node, "getBoundingClientRect").mockReturnValue({
      top: 0,
      bottom: 300,
    } as DOMRect);
    const cursor = harness!.container.querySelector("[data-composer-cursor]");
    vi.spyOn(cursor!, "getBoundingClientRect").mockReturnValue({
      top: 320,
      bottom: 335,
    } as DOMRect);
    node.scrollTop = 100;
    scrollIntoView?.mockClear();

    act(() => resizeFeed?.());

    expect(scrollIntoView).toHaveBeenCalledWith({
      block: "end",
      inline: "nearest",
    });
    expect(node.scrollTop).toBe(100);
  });

  it("keeps the anchor stable when a viewport resize lands mid-gesture", () => {
    renderFeed(
      snapshotWith([
        commandItem({
          id: 7,
          phase: "editing",
          command: "cat",
          cursorOffset: 3,
        }),
      ]),
    );
    const node = scrollContainer();
    setScrollMetrics(node, { scrollHeight: 1000, clientHeight: 300 });
    vi.spyOn(node, "getBoundingClientRect").mockReturnValue({
      top: 0,
      bottom: 300,
    } as DOMRect);
    const cursor = harness!.container.querySelector("[data-composer-cursor]");
    vi.spyOn(cursor!, "getBoundingClientRect").mockReturnValue({
      top: 320,
      bottom: 335,
    } as DOMRect);
    scrollTo(node, 0);

    act(() => {
      node.dispatchEvent(touchEvent("pointerdown", { x: 10, y: 10, at: 100 }));
    });
    act(() => harness!.feed.current?.revealLive());
    scrollIntoView?.mockClear();

    act(() => resizeFeed?.());

    expect(scrollIntoView).not.toHaveBeenCalled();

    act(() => {
      node.dispatchEvent(touchEvent("pointerup", { x: 10, y: 10, at: 200 }));
    });
    act(() => resizeFeed?.());

    expect(scrollIntoView).toHaveBeenCalledWith({
      block: "end",
      inline: "nearest",
    });
  });

  it("stops following on manual scroll and marks new output unread", () => {
    renderFeed(
      snapshotWith([
        commandItem({
          id: 2,
          phase: "completed",
          command: "first",
          output: ["one"],
          exitStatus: 0,
        }),
      ]),
    );
    const node = scrollContainer();
    setScrollMetrics(node, { scrollHeight: 1000, clientHeight: 300 });

    scrollTo(node, 0);

    expect(buttonByLabel("Jump to latest")).toBeTruthy();
    expect(buttonByLabel("Jump to latest").textContent).toBe("Jump to latest");

    rerender(
      snapshotWith(
        [
          commandItem({
            id: 2,
            phase: "completed",
            command: "first",
            output: ["one"],
            exitStatus: 0,
          }),
          commandItem({
            id: 3,
            phase: "running",
            command: "second",
            output: ["two"],
          }),
        ],
        2,
      ),
    );

    const jump = buttonByLabel("Jump to latest");
    expect(jump.textContent).toBe("New output");

    click(jump);

    expect(harness!.onFocusInput).not.toHaveBeenCalled();
    expect(
      harness!.container.querySelector('button[aria-label="Jump to latest"]'),
    ).toBeNull();
  });

  it("stays live while the bottom sentinel is visible even if scroll metrics lag", () => {
    renderFeed(
      snapshotWith([
        commandItem({ id: 2, phase: "completed", command: "first" }),
        commandItem({
          id: 3,
          phase: "running",
          command: "pi --tui-mode regular",
        }),
      ]),
    );
    const node = scrollContainer();
    setScrollMetrics(node, { scrollHeight: 1000, clientHeight: 300 });
    vi.spyOn(node, "getBoundingClientRect").mockReturnValue({
      top: 0,
      bottom: 300,
    } as DOMRect);
    const end = harness!.container.querySelector("[data-live-end]");
    if (!end) throw new Error("live end sentinel missing");
    vi.spyOn(end, "getBoundingClientRect").mockReturnValue({
      top: 280,
      bottom: 281,
      width: 200,
      height: 1,
    } as DOMRect);

    scrollTo(node, 0);

    expect(
      harness!.container.querySelector('button[aria-label="Jump to latest"]'),
    ).toBeNull();
  });

  it("touching history enters inspecting so selection is not disturbed", () => {
    renderFeed(
      snapshotWith([
        commandItem({
          id: 2,
          phase: "completed",
          command: "first",
          output: ["one"],
          exitStatus: 0,
        }),
      ]),
    );
    const node = scrollContainer();
    setScrollMetrics(node, { scrollHeight: 1000, clientHeight: 300 });

    const card = harness!.container.querySelector('[data-feed-item="2"]')!;
    act(() => {
      card.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    });

    expect(buttonByLabel("Jump to latest")).toBeTruthy();

    rerender(
      snapshotWith(
        [
          commandItem({
            id: 2,
            phase: "completed",
            command: "first",
            output: ["one"],
            exitStatus: 0,
          }),
          commandItem({
            id: 3,
            phase: "running",
            command: "second",
            output: ["two"],
          }),
        ],
        2,
      ),
    );

    expect(buttonByLabel("Jump to latest").textContent).toBe("New output");
  });

  it("does not overlay touch scrolling with command navigation arrows", () => {
    renderFeed(
      snapshotWith([
        commandItem({ id: 2, phase: "completed", command: "first" }),
        commandItem({ id: 3, phase: "editing", command: "" }),
      ]),
    );

    expect(
      harness!.container.querySelector('button[aria-label="Previous command"]'),
    ).toBeNull();
    expect(
      harness!.container.querySelector('button[aria-label="Next command"]'),
    ).toBeNull();
    expect(
      harness!.container.querySelector('button[aria-label="Jump to latest"]'),
    ).toBeNull();
  });
});
