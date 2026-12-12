import { act } from "react";
import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { expect, it, vi } from "vitest";
import { InstallKey } from "./InstallKey";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
const key = {
  name: "Device",
  fingerprint: "SHA256:fixture",
  id: "demo",
  needsPassphrase: false,
};
const vault = { unlocked: true, keys: [key] };

function setup() {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() =>
    root.render(
      <InstallKey sessionId={42} destination="fixture@example.test" />,
    ),
  );
  const click = async (label: string) =>
    act(() =>
      Promise.resolve(
        [...host.querySelectorAll("button")]
          .find((b) => b.textContent === label)!
          .click(),
      ),
    );
  const close = () => {
    act(() => root.unmount());
    host.remove();
    vi.mocked(invoke).mockReset();
  };
  return { host, click, close };
}

it("binds confirmation to the selected fingerprint and never edits the saved login", async () => {
  const { host, click, close } = setup();
  try {
    vi.mocked(invoke)
      .mockResolvedValueOnce(vault)
      .mockRejectedValueOnce("Key login failed");
    await click("Install public key");
    const select = host.querySelector("select")!;
    act(() => {
      select.value = key.id;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(host.textContent).toContain(key.fingerprint);
    expect(host.textContent).toContain("fixture@example.test");
    expect(invoke).toHaveBeenCalledTimes(1);
    await click("Confirm installation and verify login");
    expect(invoke).toHaveBeenLastCalledWith("install_public_key", {
      id: key.id,
      sessionId: 42,
      fingerprint: key.fingerprint,
      confirmed: true,
      passphrase: null,
    });
    expect(host.textContent).toContain("Key login failed");
    expect(invoke).toHaveBeenCalledTimes(2);
  } finally {
    close();
  }
});

it("discards key metadata returned after the vault locks", async () => {
  const { host, click, close } = setup();
  try {
    let resolve!: (value: typeof vault) => void;
    vi.mocked(invoke).mockReturnValueOnce(
      new Promise<typeof vault>((done) => {
        resolve = done;
      }),
    );
    await click("Install public key");
    act(() => {
      window.dispatchEvent(new Event("shitty:vault-locked"));
    });
    await act(() => Promise.resolve(resolve(vault)));
    expect(host.querySelector("select")).toBeNull();
    expect(host.textContent).not.toContain(key.name);
  } finally {
    close();
  }
});
