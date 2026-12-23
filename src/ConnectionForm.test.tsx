import { act as reactAct } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";

import { ConnectionForm } from "./ConnectionForm";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  Channel: vi.fn(),
  isTauri: () => true,
}));

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// Flush IPC-backed effects even when the triggering DOM event is synchronous.
function act(action: () => unknown) {
  return reactAct(() => Promise.resolve(action()));
}

const savedKey = {
  id: "aabbccdd-1234-4321-abcd-0123456789ab",
  name: "Phone key",
  fingerprint: "SHA256:test",
};
beforeEach(() => {
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockResolvedValue({ available: false, keys: [] });
});

const mounted: Array<{
  root: ReturnType<typeof createRoot>;
  host: HTMLElement;
}> = [];
afterEach(() => {
  for (const { root, host } of mounted.splice(0)) {
    reactAct(() => root.unmount());
    host.remove();
  }
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function renderForm() {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  const onConnect = vi.fn().mockResolvedValue(undefined);
  await act(() =>
    root.render(
      <ConnectionForm
        disabled={false}
        onConnect={onConnect}
        defaults={{
          host: "example.com",
          port: "22",
          username: "user",
          configured: false,
        }}
      />,
    ),
  );
  return { host, onConnect };
}

function button(host: HTMLElement, text: string) {
  const result = [...host.querySelectorAll("button")].find(
    (b) => b.textContent === text,
  );
  if (!result) throw new Error(`Missing button: ${text}`);
  return result;
}

it("prefills editable connection fields and focuses an empty password", () => {
  const markup = renderToStaticMarkup(
    <ConnectionForm
      disabled={false}
      onConnect={() => Promise.resolve()}
      defaults={{
        host: "192.168.0.10",
        username: "user",
        port: "22",
        configured: true,
      }}
    />,
  );
  expect(markup).toContain('value="192.168.0.10"');
  expect(markup).toContain('value="user"');
  expect(markup).toContain('type="password"');
  expect(markup).toContain('autofocus=""');
  expect(markup).toMatch(/type="password"[^>]*value=""/);
});

it("scrolls the focused password into view when the keyboard shrinks the form", async () => {
  let resizeForm = () => {};
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resizeForm = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
  const { host } = await renderForm();
  const form = host.querySelector("form")!;
  const password = host.querySelector<HTMLInputElement>(
    'input[type="password"]',
  )!;
  let height = 400;
  Object.defineProperty(form, "clientHeight", { get: () => height });
  vi.spyOn(form, "getBoundingClientRect").mockImplementation(
    () => new DOMRect(0, 20, 320, height),
  );
  vi.spyOn(password, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 320, 320, 40),
  );
  password.focus();
  resizeForm();
  height = 280;
  resizeForm();
  expect(form.scrollTop).toBe(60);
});

it("connects using only a saved-key identifier so native code must authenticate and unlock it", async () => {
  vi.mocked(invoke).mockResolvedValue({ available: true, keys: [savedKey] });
  const { host, onConnect } = await renderForm();
  await act(() => button(host, "Private key").click());
  const select = host.querySelector("select");
  expect(select).not.toBeNull();
  await act(() => {
    select!.value = savedKey.id;
    select!.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(host.querySelector("textarea")).toBeNull();
  expect(host.textContent).toContain("SHA256:test");
  await act(() =>
    host
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
  expect(onConnect).toHaveBeenCalledWith(
    expect.objectContaining({
      authentication: {
        type: "savedKey",
        keyId: savedKey.id,
        passphrase: null,
      },
    }),
  );
  expect(vi.mocked(invoke).mock.calls.map(([command]) => command)).toEqual([
    "key_store_list",
  ]);
});

async function changeText(
  element: HTMLInputElement | HTMLTextAreaElement,
  value: string,
) {
  await act(() => {
    const prototype =
      element instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(
      element,
      value,
    );
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("saves explicitly, selects the returned metadata and removes raw credentials from the form", async () => {
  vi.mocked(invoke).mockImplementation((command) =>
    Promise.resolve(
      command === "key_store_list" ? { available: true, keys: [] } : savedKey,
    ),
  );
  const { host, onConnect } = await renderForm();
  await act(() => button(host, "Private key").click());
  await changeText(host.querySelector("textarea")!, "synthetic-key");
  const name = host.querySelector<HTMLInputElement>(
    'input[aria-label="Key name"]',
  );
  expect(name).not.toBeNull();
  await changeText(name!, "Phone key");
  await changeText(
    host.querySelector('input[type="password"]')!,
    "runtime-passphrase",
  );
  await act(() => button(host, "Save key on this device").click());
  expect(invoke).toHaveBeenCalledWith("key_store_save", {
    request: {
      name: "Phone key",
      privateKey: "synthetic-key",
      passphrase: "runtime-passphrase",
    },
  });
  expect(host.querySelector("select")?.value).toBe(savedKey.id);
  expect(host.querySelector("textarea")).toBeNull();
  expect(
    host.querySelector<HTMLInputElement>('input[type="password"]')?.value,
  ).toBe("");
  expect(onConnect).not.toHaveBeenCalled();
});

it("requires confirmation before deleting a saved key and returns to import/paste afterward", async () => {
  vi.mocked(invoke).mockImplementation((command) =>
    Promise.resolve(
      command === "key_store_list"
        ? { available: true, keys: [savedKey] }
        : undefined,
    ),
  );
  const { host } = await renderForm();
  await act(() => button(host, "Private key").click());
  await act(() => {
    host.querySelector("select")!.value = savedKey.id;
    host
      .querySelector("select")!
      .dispatchEvent(new Event("change", { bubbles: true }));
  });
  await act(() => button(host, "Delete saved key").click());
  expect(invoke).not.toHaveBeenCalledWith(
    "key_store_delete",
    expect.anything(),
  );
  await act(() => button(host, "Confirm delete").click());
  expect(invoke).toHaveBeenCalledWith("key_store_delete", { id: savedKey.id });
  expect(host.querySelector("select")).toBeNull();
  expect(host.querySelector("textarea")).not.toBeNull();
});

it("blocks concurrent operations while authenticating and preserves the key when authentication is cancelled", async () => {
  let rejectSave!: (error: string) => void;
  vi.mocked(invoke).mockImplementation((command) =>
    command === "key_store_list"
      ? Promise.resolve({ available: true, keys: [] })
      : new Promise((_resolve, reject) => {
          rejectSave = reject;
        }),
  );
  const { host, onConnect } = await renderForm();
  await act(() => button(host, "Private key").click());
  await changeText(host.querySelector("textarea")!, "synthetic-key");
  await changeText(
    host.querySelector('input[aria-label="Key name"]')!,
    "Phone key",
  );
  await act(() => button(host, "Save key on this device").click());
  expect(host.querySelector("fieldset")?.disabled).toBe(true);
  await act(() =>
    host
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
  expect(onConnect).not.toHaveBeenCalled();
  await act(() => rejectSave("Device authentication cancelled."));
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(
    "cancelled",
  );
  expect(host.querySelector("textarea")?.value).toBe("synthetic-key");
  expect(host.querySelector("fieldset")?.disabled).toBe(false);
});

async function importFile(input: HTMLInputElement, file: File) {
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  await act(async () => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
}

it.each(["", "ssh-ed25519 AAAA public-key", "not a private key"])(
  "rejects non-private-key files (%s)",
  async (contents) => {
    const { host } = await renderForm();
    await act(() => button(host, "Private key").click());
    await importFile(
      host.querySelector('input[type="file"]')!,
      new File([contents], "wrong-file"),
    );
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "private key",
    );
    expect(host.querySelector("textarea")?.value).toBe("");
  },
);

it("blocks connection during file reads and aborts the read when the form unmounts", async () => {
  vi.spyOn(FileReader.prototype, "readAsText").mockImplementation(() => {});
  const abort = vi.spyOn(FileReader.prototype, "abort");
  const { host, onConnect } = await renderForm();
  await act(() => button(host, "Private key").click());
  await importFile(
    host.querySelector('input[type="file"]')!,
    new File(["pending"], "key"),
  );
  expect(host.querySelector("fieldset")?.disabled).toBe(true);
  await act(() =>
    host
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
  expect(onConnect).not.toHaveBeenCalled();
  const { root } = mounted.pop()!;
  reactAct(() => root.unmount());
  host.remove();
  expect(abort).toHaveBeenCalledOnce();
});

it("rejects oversized files without loading their contents", async () => {
  const { host } = await renderForm();
  await act(() => button(host, "Private key").click());
  const file = new File(["x".repeat(1024 * 1024 + 1)], "large-key");
  const read = vi.spyOn(FileReader.prototype, "readAsText");
  await importFile(host.querySelector('input[type="file"]')!, file);
  expect(read).not.toHaveBeenCalled();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("1 MiB");
  read.mockRestore();
});

it("imports a private-key file and submits its exact contents through the existing authentication path", async () => {
  const { host, onConnect } = await renderForm();
  await act(() => button(host, "Private key").click());
  const input = host.querySelector<HTMLInputElement>('input[type="file"]');
  expect(input).not.toBeNull();
  const key =
    "-----BEGIN OPENSSH PRIVATE KEY-----\nfixture\n-----END OPENSSH PRIVATE KEY-----\n";
  await importFile(
    input!,
    new File([key], "id_ed25519", { type: "application/octet-stream" }),
  );
  expect(host.querySelector("textarea")?.value).toBe(key);
  await act(() =>
    host
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
  expect(onConnect).toHaveBeenCalledWith(
    expect.objectContaining({
      authentication: { type: "privateKey", privateKey: key, passphrase: null },
    }),
  );
  expect(host.querySelector("textarea")?.value).toBe("");
});
