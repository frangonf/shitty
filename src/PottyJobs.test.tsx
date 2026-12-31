import { act } from "react";
import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { it, expect, vi } from "vitest";
import { PottyJobs } from "./PottyJobs";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
const job = {
  name: "checks",
  id: "45eda644-7391-4100-bab4-160e94ba55ce",
  ended: 7,
  exitCode: 7,
  captured: true,
};
const transcript = { text: "<test> failed", truncated: false };
function mount() {
  const node = document.createElement("div");
  const root = createRoot(node);
  act(() => root.render(<PottyJobs sessionId={42} />));
  const field = node.querySelector("input")!;
  act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(field, "/demo project");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const button = (name: string) =>
    [...node.querySelectorAll("button")].find((el) =>
      el.textContent?.includes(name),
    )!;
  const close = () => {
    act(() => root.unmount());
    vi.mocked(invoke).mockReset();
  };
  return { node, button, field, close };
}
it("queries the existing SSH session and fetches only a chosen captured job", async () => {
  const { node, button, close } = mount();
  try {
    vi.mocked(invoke)
      .mockResolvedValueOnce([
        job,
        { ...job, id: "another", captured: false, name: "no-copy" },
      ])
      .mockResolvedValueOnce({ id: job.id, transcript });
    await act(() => Promise.resolve(button("List jobs").click()));
    expect(invoke).toHaveBeenCalledExactlyOnceWith("potty_jobs", {
      project: "/demo project",
      sessionId: 42,
    });
    expect(button("no-copy").disabled).toBe(true);
    await act(() => Promise.resolve(button("checks").click()));
    expect(invoke).toHaveBeenLastCalledWith("potty_result", {
      project: "/demo project",
      sessionId: 42,
      id: job.id,
    });
    expect(node.querySelector("code")?.textContent).toBe("<test> failed");
    expect(node.querySelector("test")).toBeNull();
    act(() => button("Back to jobs").click());
    expect(node.textContent).not.toContain("<test>");
  } finally {
    close();
  }
});
it("clears stale job states after a failed refresh", async () => {
  const { node, button, close } = mount();
  try {
    vi.mocked(invoke)
      .mockResolvedValueOnce([job])
      .mockRejectedValueOnce(new Error("Invalid Potty response."));
    await act(() => Promise.resolve(button("List jobs").click()));
    expect(button("checks")).toBeDefined();
    await act(() => Promise.resolve(button("Refresh jobs").click()));
    expect(node.textContent).toContain("Could not read the project");
    expect(node.textContent).not.toContain("checks");
    expect(button("List jobs").disabled).toBe(false);
  } finally {
    close();
  }
});

it("distinguishes an empty capture from an evicted one and prioritizes signals", async () => {
  const { node, button, close } = mount();
  try {
    vi.mocked(invoke)
      .mockResolvedValueOnce([{ ...job, exitCode: 0, signal: 15 }])
      .mockResolvedValueOnce({
        id: job.id,
        transcript: { text: "", truncated: false },
      })
      .mockResolvedValueOnce({ id: job.id, transcript: null });
    await act(() => Promise.resolve(button("List jobs").click()));
    expect(button("checks").textContent).toContain("Signal 15");
    await act(() => Promise.resolve(button("checks").click()));
    expect(node.textContent).toContain("No output.");
    act(() => button("Back to jobs").click());
    await act(() => Promise.resolve(button("checks").click()));
    expect(node.textContent).toContain("Output is no longer available.");
    expect(node.textContent).not.toContain("No output.");
  } finally {
    close();
  }
});

it("discards late results after a vault lock", async () => {
  const { node, button, field, close } = mount();
  try {
    let resolve!: (data: unknown) => void;
    const pending = new Promise<unknown>((r) => {
      resolve = r;
    });
    vi.mocked(invoke).mockResolvedValueOnce([job]).mockReturnValueOnce(pending);
    await act(() => Promise.resolve(button("List jobs").click()));
    act(() => button("checks").click());
    act(() => {
      window.dispatchEvent(new Event("shitty:vault-locked"));
    });
    await act(async () => {
      resolve({ id: job.id, transcript });
      await pending;
    });
    expect(field.value).toBe("");
    expect(node.textContent).not.toContain("checks");
    expect(node.textContent).not.toContain("failed");
  } finally {
    close();
  }
});
