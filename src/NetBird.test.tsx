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

it("keeps the route on a saved host when signed out and requires explicit removal", async () => {
  vi.mocked(invoke).mockResolvedValue(false);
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
  vi.mocked(invoke)
    .mockResolvedValueOnce(false)
    .mockRejectedValueOnce("Could not join NetBird.")
    .mockResolvedValueOnce(false)
    .mockResolvedValue(undefined);
  const { dom, close } = await render("host");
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
