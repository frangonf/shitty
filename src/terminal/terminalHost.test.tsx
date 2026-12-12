import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { ConversationFeed } from "./ConversationFeed";
import { UI_SNAPSHOT_VERSION } from "../shittyui/core";
import { demoSnapshot } from "./snapshot";
import type { TerminalHost } from "./terminalHost";
import { useTerminalSnapshots } from "./useTerminalSnapshots";

vi.mock("@tauri-apps/api/core", () => {
  throw new Error("The feed must load without Tauri");
});

it("consumes a read-only host, resyncs retained history and falls back on invalid data", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.useFakeTimers();
  const node = document.createElement("div");
  const root = createRoot(node);
  const failed = vi.fn();
  const copy = vi.fn().mockRejectedValue(new Error("denied"));
  const snapshot = {
    version: UI_SNAPSHOT_VERSION,
    revision: 1,
    integration: "active",
    items: [
      {
        kind: "command",
        id: 2,
        phase: "completed",
        command: "pwd",
        cursorOffset: null,
        output: ["/project"],
        workingDirectory: null,
        exitStatus: 0,
        commandTruncated: false,
        outputTruncated: false,
      },
      {
        kind: "command",
        id: 3,
        phase: "editing",
        command: "",
        cursorOffset: 0,
        output: [],
        workingDirectory: null,
        exitStatus: null,
        commandTruncated: false,
        outputTruncated: false,
      },
    ],
  };
  let recover!: (feed: typeof snapshot) => void;
  const refreshed = new Promise<typeof snapshot>((resolve) => {
    recover = resolve;
  });
  const readFeed = vi
    .fn()
    .mockResolvedValueOnce(snapshot)
    .mockResolvedValueOnce({ ...snapshot, revision: 2, retained: [7, 8] })
    .mockReturnValueOnce(refreshed)
    .mockResolvedValueOnce({ ...snapshot, version: 99 });
  const source: TerminalHost = {
    readFrame: () => Promise.resolve(demoSnapshot()),
    readFeed,
  };
  function View({ revision }: { revision: number }) {
    const { uiSnapshot, rendererMetrics, feedFailed } = useTerminalSnapshots(
      source,
      { frameRevision: 0, uiRevision: revision },
      true,
      failed,
    );
    if (feedFailed) return <p>Grid</p>;
    return (
      <ConversationFeed
        snapshot={uiSnapshot}
        liveVtFrame={null}
        rendererMetrics={rendererMetrics}
        cellHeight={18}
        cellWidth={8}
        onCopy={copy}
      />
    );
  }
  async function render(revision: number) {
    act(() => root.render(<View revision={revision} />));
    await act(() => vi.advanceTimersByTimeAsync(48));
  }
  try {
    await render(1);
    expect(node.textContent).toContain("/project");
    expect(
      node.querySelector('[aria-label="Edit command at the live prompt"]'),
    ).toBeNull();
    expect(
      node.querySelector<HTMLButtonElement>(
        '[aria-label="Focus the live shell prompt"]',
      )?.disabled,
    ).toBe(true);
    const buttons = () => [...node.querySelectorAll("button")];
    act(() =>
      buttons()
        .find((b) => b.getAttribute("aria-label") === "Result actions")!
        .click(),
    );
    expect(node.textContent).not.toContain("Share result");
    await act(async () => {
      buttons()
        .find((b) => b.textContent === "Copy result")!
        .click();
      await Promise.resolve();
    });
    expect(copy).toHaveBeenCalledWith("pwd\n/project\n");
    expect(node.textContent).toContain("Could not copy");
    expect(node.textContent).not.toContain("Copied");
    await render(2);
    expect(readFeed.mock.calls).toEqual([[null], [2], [null]]);
    expect(node.textContent).toBe("Grid");
    await act(async () => {
      recover({ ...snapshot, revision: 2 });
      await refreshed;
    });
    expect(node.textContent).toContain("/project");
    expect(failed).not.toHaveBeenCalled();
    await render(3);
    expect(failed).toHaveBeenCalledOnce();
    expect(node.textContent).toBe("Grid");
  } finally {
    act(() => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
