import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

import { TerminalModeToggle } from "./TerminalModeToggle";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe("terminal mode toggle", () => {
  it("exposes the selected mode and switches from an explicit button", () => {
    const onMode = vi.fn();
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    act(() => {
      root.render(<TerminalModeToggle mode="blocks" onMode={onMode} />);
    });
    const buttons = host.querySelectorAll("button");
    expect(buttons).toHaveLength(2);
    expect(buttons[0]?.textContent).toBe("ShittyUI");
    expect(buttons[1]?.textContent).toBe("Terminal");
    expect(host.textContent).not.toContain("Blocks");
    expect(buttons[0]?.getAttribute("aria-pressed")).toBe("true");
    expect(buttons[1]?.getAttribute("aria-pressed")).toBe("false");

    act(() => buttons[1]?.click());
    expect(onMode).toHaveBeenCalledWith("terminal");

    act(() => root.unmount());
    host.remove();
  });

  it("disables mode changes while an alternate-screen application owns the grid", () => {
    const onMode = vi.fn();
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    act(() => {
      root.render(
        <TerminalModeToggle mode="terminal" disabled onMode={onMode} />,
      );
    });
    const buttons = host.querySelectorAll("button");
    expect(Array.from(buttons).every((button) => button.disabled)).toBe(true);

    act(() => buttons[0]?.click());
    expect(onMode).not.toHaveBeenCalled();

    act(() => root.unmount());
    host.remove();
  });
});
