import { act } from "react";
import { createRoot } from "react-dom/client";
import { it, expect, vi } from "vitest";
import { ToolReport } from "./ToolReport";
it("shows explicit output and changes separately and keeps copy local", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const node = document.createElement("div");
  const root = createRoot(node);
  const copy = vi.fn().mockResolvedValue(undefined);
  try {
    act(() =>
      root.render(
        <ToolReport
          result={{
            kind: "result",
            name: "edit",
            path: "src/lib.rs",
            failed: true,
            text: "failed check",
            diff: "-before\n+after",
            diffTruncated: true,
          }}
          copy={copy}
        />,
      ),
    );
    expect(node.querySelector("code")).toBeNull();
    const click = (name: string) =>
      act(() =>
        Promise.resolve(
          [...node.querySelectorAll("button")]
            .find(
              (b) =>
                b.textContent?.includes(name) &&
                (name !== "Diff" || b.textContent === "Diff"),
            )!
            .click(),
        ),
      );
    await click("edit");
    expect(node.querySelector("code")?.textContent).toBe("failed check");
    await click("Diff");
    expect(node.querySelector('[data-change="add"] code')?.textContent).toBe(
      "+after",
    );
    expect(node.textContent).toContain("Only part");
    await click("Copy diff");
    expect(copy).toHaveBeenCalledWith("-before\n+after");
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
