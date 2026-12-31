import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

import { TerminalSettings } from "./TerminalSettings";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe("terminal settings", () => {
  it("exposes connection, presentation, and current-orientation header controls", () => {
    const onHeaderVisible = vi.fn();
    const onMode = vi.fn();
    const onDisconnect = vi.fn();
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    act(() => {
      root.render(
        <TerminalSettings
          presentation
          session={{
            host: "example.com",
            status: "connected",
            mode: "blocks",
            modeDisabled: false,
            onMode,
            stopRecovery: vi.fn(),
            onDisconnect,
          }}
          defaultView="terminal"
          onDefaultView={vi.fn()}
          appearance="system"
          onAppearance={vi.fn()}
          fontSize={16}
          onFontSize={vi.fn()}
          headerVisible={false}
          orientation="landscape"
          keyRowVisibility="always"
          onKeyRowVisibility={vi.fn()}
          onHeaderVisible={onHeaderVisible}
          onClose={vi.fn()}
        />,
      );
    });

    expect(host.textContent).toContain("connected · example.com");
    expect(host.textContent).toContain("Landscape preference");
    const headerSwitch = host.querySelector<HTMLButtonElement>(
      'button[role="switch"]',
    );
    expect(headerSwitch?.getAttribute("aria-checked")).toBe("false");
    act(() => headerSwitch?.click());
    expect(onHeaderVisible).toHaveBeenCalledWith(true);

    const terminalMode = Array.from(host.querySelectorAll("button")).find(
      (button) => button.textContent === "Terminal",
    );
    act(() => terminalMode?.click());
    expect(onMode).toHaveBeenCalledWith("terminal");

    const disconnect = Array.from(host.querySelectorAll("button")).find(
      (button) => button.textContent === "Disconnect",
    );
    act(() => disconnect?.click());
    expect(onDisconnect).toHaveBeenCalledOnce();

    act(() => root.unmount());
    host.remove();
  });
});
