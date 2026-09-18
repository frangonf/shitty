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
import {
  UI_SNAPSHOT_VERSION,
  type CommandItem,
  type ShittyUiSnapshot,
} from "./semanticSnapshot";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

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
  onSubmitCommand: Mock<() => void>;
  onCopy: Mock<(text: string) => void>;
}

let harness: Harness | null = null;
let scrollIntoView: Mock<
  (arg?: boolean | ScrollIntoViewOptions) => void
> | null = null;
let resizeFeed: (() => void) | null = null;

function renderFeed(snapshot: ShittyUiSnapshot | null): Harness {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const feed = createRef<ConversationFeedHandle>();
  const onFocusInput = vi.fn<() => void>();
  const onReuseCommand = vi.fn<(command: string) => void>();
  const onInsertCompletion = vi.fn<(candidate: string) => void>();
  const onSubmitCommand = vi.fn<() => void>();
  const onCopy = vi.fn<(text: string) => void>();
  act(() => {
    root.render(
      <ConversationFeed
        ref={feed}
        snapshot={snapshot}
        onFocusInput={onFocusInput}
        onReuseCommand={onReuseCommand}
        onInsertCompletion={onInsertCompletion}
        onSubmitCommand={onSubmitCommand}
        onCopy={onCopy}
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
    onSubmitCommand,
    onCopy,
  };
  return harness;
}

function rerender(snapshot: ShittyUiSnapshot | null): void {
  const current = harness;
  if (!current) throw new Error("render the feed first");
  act(() => {
    current.root.render(
      <ConversationFeed
        ref={current.feed}
        snapshot={snapshot}
        onFocusInput={current.onFocusInput}
        onReuseCommand={current.onReuseCommand}
        onInsertCompletion={current.onInsertCompletion}
        onSubmitCommand={current.onSubmitCommand}
        onCopy={current.onCopy}
      />,
    );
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

describe("ShittyUI conversation feed", () => {
  beforeEach(() => {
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
          workingDirectory: "/home/fran",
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
    expect(markup).toContain("streaming output");
    expect(markup).toContain("git status");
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

  it("submits only from a bottom-aligned send button as the composer grows", () => {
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

    const send = buttonByLabel("Run command");
    expect(send.className).toContain("self-end");
    expect(send.closest("[data-feed-item]")?.className).toContain(
      "scroll-mb-16",
    );
    const mouseDown = new MouseEvent("mousedown", {
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      send.dispatchEvent(mouseDown);
      send.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(mouseDown.defaultPrevented).toBe(true);
    expect(harness!.onSubmitCommand).toHaveBeenCalledOnce();
    expect(harness!.onFocusInput).not.toHaveBeenCalled();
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

  it("submits the authored buffer without accepting a dimmed suggestion", () => {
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

    click(buttonByLabel("Run command"));

    expect(harness!.onSubmitCommand).toHaveBeenCalledOnce();
    expect(harness!.onFocusInput).not.toHaveBeenCalled();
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
