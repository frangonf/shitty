import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

import { KeyBar } from "./KeyBar";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe("terminal key bar", () => {
  it("places settings in the horizontally scrolling key strip after Ctrl+C", () => {
    const onOpenSettings = vi.fn();
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    act(() => {
      root.render(<KeyBar onKey={vi.fn()} onOpenSettings={onOpenSettings} />);
    });

    const settings = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Settings"]',
    );
    expect(settings).not.toBeNull();
    expect(settings?.parentElement?.className).toContain("overflow-x-auto");
    expect(settings?.previousElementSibling?.getAttribute("aria-label")).toBe(
      "Ctrl+C",
    );
    act(() => settings?.click());
    expect(onOpenSettings).toHaveBeenCalledOnce();

    act(() => root.unmount());
    host.remove();
  });
});
