import { invoke } from "@tauri-apps/api/core";
import { act as reactAct } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { HostField, NetBird } from "./NetBird";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  isTauri: () => true,
}));

function act(action: () => void) {
  return reactAct(() => Promise.resolve(action()));
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.mocked(invoke).mockReset();
});

async function render(host: string) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Android");
  const dom = document.createElement("div");
  const root = createRoot(dom);
  await act(() => {
    root.render(
      <NetBird disabled={false}>
        <form id="server">
          <HostField defaultValue={host} className="" />
        </form>
      </NetBird>,
    );
  });
  return { dom, close: () => act(() => root.unmount()) };
}

function mockNetwork() {
  const state = {
    joined: false,
    available: false,
    saved: false,

    failPeers: false,
    peers: [
      { ip: "100.99.0.2", name: "build.shitty.test", status: "Connected" },
    ],
  };
  vi.mocked(invoke).mockImplementation((command) => {
    switch (command) {
      case "netbird_status":
        return Promise.resolve(state.joined);
      case "netbird_vault_status":
        return Promise.resolve({
          available: state.available,
          saved: state.saved,
        });
      case "netbird_peers":
        return state.failPeers
          ? Promise.reject(new Error("offline"))
          : Promise.resolve(state.peers);
      case "netbird_join":
        state.joined = true;
        break;
      case "netbird_save":
        state.saved = true;
        break;
      case "netbird_reconnect":
        state.joined = true;
        break;
      case "netbird_leave":
        state.joined = false;
        break;
      case "netbird_forget":
        state.saved = false;
        break;
      default:
        throw new Error("Unexpected command");
    }
    return Promise.resolve(undefined);
  });
  return state;
}

function click(dom: HTMLElement, label: string) {
  const button = Array.from(dom.querySelectorAll("button")).find(
    (b) => b.textContent === label,
  );
  expect(button).toBeDefined();
  return act(() => button!.click());
}

it("keeps the route on a saved host when signed out and requires explicit removal", async () => {
  mockNetwork();
  const { dom, close } = await render("netbird://100.99.0.2");
  const form = dom.querySelector<HTMLFormElement>("#server")!;
  const route = form.querySelector<HTMLInputElement>("input[type=checkbox]")!;
  expect(route.checked).toBe(true);
  expect(new FormData(form).get("host")).toBe("netbird://100.99.0.2");
  await act(() => route.click());
  expect(new FormData(form).get("host")).toBe("100.99.0.2");
  await act(() => route.click());
  expect(new FormData(form).get("host")).toBe("netbird://100.99.0.2");
  await close();
});

it("clears the key after failure, retries and confirms disconnect", async () => {
  mockNetwork();
  const { dom, close } = await render("host");
  vi.mocked(invoke).mockRejectedValueOnce("Could not join NetBird.");
  const form = dom.querySelector<HTMLFormElement>("details form")!;
  const key = form.querySelector<HTMLInputElement>("[name=setupKey]")!;
  const url = form.querySelector<HTMLInputElement>("[name=managementUrl]")!;
  expect(key.type).toBe("password");
  const submit = async () => {
    key.value = "fixture-key";
    await act(() => {
      form.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
    });
  };
  url.value = "https://management.example";
  await submit();
  expect(invoke).toHaveBeenCalledWith("netbird_join", {
    managementUrl: url.value,
    setupKey: "fixture-key",
  });
  expect(key.value).toBe("");
  expect(dom.textContent).toContain("Could not join");
  await submit();
  expect(dom.textContent).toContain("Joined");
  const leave = dom.querySelector<HTMLButtonElement>("details button")!;
  await act(() => leave.click());
  expect(invoke).not.toHaveBeenCalledWith("netbird_leave");
  await act(() => leave.click());
  expect(invoke).toHaveBeenCalledWith("netbird_leave");
  expect(dom.textContent).toContain("Join a network");
  await close();
});

it("reconnects after remount without sending credentials to the WebView, then forgets explicitly", async () => {
  const state = mockNetwork();
  state.available = true;
  const first = await render("");
  const form = first.dom.querySelector<HTMLFormElement>("details form")!;
  await act(() =>
    form.querySelector<HTMLInputElement>("input[type=checkbox]")!.click(),
  );
  expect(form.textContent).toContain("ephemeral peers disabled");
  form.querySelector<HTMLInputElement>("[name=setupKey]")!.value = "single-use";
  await act(() =>
    form.dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    ),
  );
  expect(invoke).toHaveBeenCalledWith("netbird_save");
  expect(state.saved).toBe(true);
  await first.close();
  state.joined = false;
  const { dom, close } = await render("");
  expect(dom.querySelector("[name=setupKey]")).toBeNull();
  expect(invoke).not.toHaveBeenCalledWith("netbird_reconnect");
  await click(dom, "Unlock and reconnect");
  expect(invoke).toHaveBeenCalledWith("netbird_reconnect");
  expect(dom.textContent).toContain("Identity saved");
  await click(dom, "Leave NetBird");
  await click(dom, "Disconnect all NetBird sessions");
  expect(state.saved).toBe(true);
  await click(dom, "Forget this device");
  expect(invoke).not.toHaveBeenCalledWith("netbird_forget");
  await click(dom, "Delete saved identity");
  expect(dom.querySelector("[name=setupKey]")).not.toBeNull();
  await close();
});

it("keeps the active enrollment when the user cancels saving", async () => {
  const state = mockNetwork();
  state.available = true;
  const { dom, close } = await render("");
  vi.mocked(invoke)
    .mockImplementationOnce(() => {
      state.joined = true;
      return Promise.resolve();
    })
    .mockRejectedValueOnce("Identity not saved.");
  const form = dom.querySelector<HTMLFormElement>("details form")!;
  await act(() =>
    form.querySelector<HTMLInputElement>("input[type=checkbox]")!.click(),
  );
  form.querySelector<HTMLInputElement>("[name=setupKey]")!.value = "fixture";
  await act(() =>
    form.dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    ),
  );
  expect(dom.textContent).toContain("Joined");
  expect(dom.textContent).toContain("Identity not saved");
  await click(dom, "Remember this device");
  expect(state.saved).toBe(true);
  await close();
});

it("filters and selects by peer name while pinning the overlay IP across refresh failures", async () => {
  const state = mockNetwork();
  state.joined = true;
  for (let n = 3; n < 11; n++)
    state.peers.push({ name: "peer" + n, ip: "100.99.0." + n, status: "Idle" });
  const { dom, close } = await render("netbird://");
  const form = dom.querySelector<HTMLFormElement>("#server")!;
  const search = form.querySelector<HTMLInputElement>(
    "[aria-label='Search NetBird peers']",
  )!;
  await act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(search, "BUILD");
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const peer = form.querySelector("select")!;
  expect(peer.options).toHaveLength(2);
  expect(peer.options[1]?.text).toContain("build.shitty.test");
  await act(() => {
    peer.value = "100.99.0.2";
    peer.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(new FormData(form).get("host")).toBe("netbird://100.99.0.2");
  state.failPeers = true;
  await click(dom, "Refresh");
  expect(dom.textContent).toContain("Peer list unavailable");
  expect(form.querySelector("select")).toBeNull();
  expect(new FormData(form).get("host")).toBe("netbird://100.99.0.2");
  await close();
});
