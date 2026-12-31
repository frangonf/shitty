import { invoke } from "@tauri-apps/api/core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PortForwards } from "./PortForwards";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const request = {
  direction: "local",
  listenPort: 8080,
  destinationHost: "127.0.0.1",
  destinationPort: 80,
};
const rule = { ...request, id: 5 };
let node: HTMLDivElement;
let root: Root;

function render(sessionId: number) {
  act(() =>
    root.render(<PortForwards key={sessionId} sessionId={sessionId} />),
  );
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  node = document.createElement("div");
  root = createRoot(node);
  render(42);
});

afterEach(() => {
  act(() => root.unmount());
  vi.mocked(invoke).mockReset();
  vi.unstubAllGlobals();
});

async function toggle() {
  await act(async () => {
    node.querySelector("summary")!.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function fill(label: string, value: string) {
  const input = [...node.querySelectorAll("label")]
    .find((item) => item.textContent?.includes(label))!
    .querySelector("input")!;
  act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
function button(text: string) {
  return [...node.querySelectorAll("button")].find(
    (item) => item.textContent === text,
  )!;
}
function click(text: string) {
  return act(() => Promise.resolve(button(text).click()));
}

it("starts and stops a validated local listener only on request", async () => {
  expect(invoke).not.toHaveBeenCalled();
  vi.mocked(invoke)
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce(rule)
    .mockResolvedValueOnce(undefined);
  await toggle();
  expect(invoke).toHaveBeenCalledExactlyOnceWith("session_forward_list", {
    sessionId: 42,
  });
  fill("Device port", "1023");
  fill("Destination port", "80");
  expect(button("Start forwarding").disabled).toBe(true);
  fill("Device port", "8080");
  for (const invalid of ["0", "65536", "1.5", "1e2", "80x"]) {
    fill("Destination port", invalid);
    expect(button("Start forwarding").disabled).toBe(true);
  }
  fill("Destination port", "80");
  await click("Start forwarding");
  expect(invoke).toHaveBeenLastCalledWith("session_forward_start", {
    sessionId: 42,
    request,
  });
  expect(node.textContent).toContain("127.0.0.1:8080");
  await click("Stop");
  expect(invoke).toHaveBeenLastCalledWith("session_forward_stop", {
    sessionId: 42,
    id: 5,
  });
  expect(node.textContent).not.toContain("127.0.0.1:8080");
});

it("recovers list errors, checks failed stops and refreshes on reopen", async () => {
  vi.mocked(invoke)
    .mockRejectedValueOnce("Connection ended.")
    .mockResolvedValueOnce([{ ...rule, destinationHost: "::1" }])
    .mockRejectedValueOnce("Stop failed.")
    .mockResolvedValueOnce([rule])
    .mockResolvedValueOnce([]);
  await toggle();
  expect(node.textContent).toContain("Connection ended.");
  await click("Refresh forwards");
  expect(node.textContent).toContain("[::1]:80");
  await click("Stop");
  expect(node.textContent).toContain("Stop failed.");
  expect(button("Stop")).toBeDefined();
  await toggle();
  expect(invoke).toHaveBeenCalledTimes(4);
  await toggle();
  expect(invoke).toHaveBeenCalledTimes(5);
  expect(button("Stop")).toBeUndefined();
});

it("clears local fields, warns and forwards only the explicit device-side destination", async () => {
  const remote = {
    ...rule,
    direction: "remote",
    id: 8,
    destinationHost: "192.168.1.25",
  };
  vi.mocked(invoke)
    .mockResolvedValueOnce([rule])
    .mockResolvedValueOnce(remote)
    .mockRejectedValueOnce("Server did not confirm cancellation.")
    .mockResolvedValueOnce([rule]);
  await toggle();
  fill("Device port", "9000");
  fill("Destination host", "db.internal");
  fill("Destination port", "5432");
  const select = node.querySelector("select")!;
  expect(select.value).toBe("local");
  act(() => {
    select.value = "remote";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(node.textContent).toContain("server settings can expose the port");
  expect(
    [...node.querySelectorAll("input")].map((input) => input.value),
  ).toEqual(["", "127.0.0.1", ""]);
  expect(button("Start remote forwarding").disabled).toBe(true);
  expect(invoke).toHaveBeenCalledTimes(1);
  fill("Server port", "8080");
  fill("Destination host from this device", remote.destinationHost);
  fill("Destination port", "80");
  await click("Start remote forwarding");
  expect(invoke).toHaveBeenLastCalledWith("session_forward_start", {
    sessionId: 42,
    request: {
      ...request,
      direction: "remote",
      destinationHost: remote.destinationHost,
    },
  });
  const stopRemote = () =>
    node.querySelector<HTMLButtonElement>(
      '[aria-label="Stop server port 8080"]',
    );
  await act(() => Promise.resolve(stopRemote()!.click()));
  expect(invoke).toHaveBeenNthCalledWith(3, "session_forward_stop", {
    sessionId: 42,
    id: 8,
  });
  expect(invoke).toHaveBeenLastCalledWith("session_forward_list", {
    sessionId: 42,
  });
  expect(node.textContent).toContain("Server did not confirm cancellation.");
  expect(stopRemote()).toBeNull();
  expect(
    node.querySelector('[aria-label="Stop device port 8080"]'),
  ).not.toBeNull();
});

it("keeps the form after bind failure without automatically retrying", async () => {
  vi.mocked(invoke)
    .mockResolvedValueOnce([])
    .mockRejectedValueOnce("Port unavailable.");
  await toggle();
  fill("Device port", "8080");
  fill("Destination host", "db.internal");
  fill("Destination port", "80");
  await click("Start forwarding");
  expect(invoke).toHaveBeenLastCalledWith("session_forward_start", {
    sessionId: 42,
    request: { ...request, destinationHost: "db.internal" },
  });
  expect(node.textContent).toContain("Port unavailable.");
  expect(button("Start forwarding").disabled).toBe(false);
  expect(button("Stop")).toBeUndefined();
  expect(invoke).toHaveBeenCalledTimes(2);
});

it("never displays a late start in a different session", async () => {
  let finish!: (value: unknown) => void;
  const pending = new Promise((resolve) => {
    finish = resolve;
  });
  vi.mocked(invoke)
    .mockResolvedValueOnce([])
    .mockReturnValueOnce(pending)
    .mockResolvedValueOnce([]);
  await toggle();
  fill("Device port", "8080");
  fill("Destination port", "80");
  await click("Start forwarding");
  expect(button("Start forwarding").matches(":disabled")).toBe(true);
  render(8);
  await toggle();
  await act(async () => {
    finish(rule);
    await pending;
  });
  expect(invoke).toHaveBeenLastCalledWith("session_forward_list", {
    sessionId: 8,
  });
  expect(button("Stop")).toBeUndefined();
});
