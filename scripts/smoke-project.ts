// Disposable foreground project only. Never read a saved link or connect to a user's manager.
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { resolve, join } from "node:path";
import type { Browser, Page } from "playwright-core";
import type { PreviewServer } from "vite";

import { launchBrowser, servePreview } from "./smoke-browser.ts";

// The private Potty checkout ships these modules without types.
interface Session {
  id: string;
  pid: number;
  send(event: { type: "input"; text: string }): boolean;
  detach(): Promise<void>;
}
interface SessionRow {
  id: string;
  pid: number;
  attached: boolean;
  observers: number;
}
interface Manager {
  open(
    receive: () => void,
    sessionId: undefined,
    profile: { mode: "clean" },
    options: { name: string; argv?: string[]; capture?: true },
  ): Promise<Session>;
  list(): Promise<SessionRow[]>;
  close(): Promise<void>;
}
interface HostModule {
  default: {
    projectBinding(path: string, options: { stateRoot: string }): unknown;
    connectProject(
      binding: unknown,
      options: { tasks: boolean; cleanOnly: boolean },
    ): Manager;
  };
}
interface Gateway {
  url: string;
  close(): Promise<void>;
}
interface WebModule {
  serveWeb: (
    manager: Manager,
    options: {
      root: string;
      profile: { mode: "clean" };
      allowTasks: boolean;
      appOrigin: string;
    },
  ) => Promise<Gateway>;
}
declare global {
  interface Window {
    copied?: string;
  }
}

const potty = resolve(process.env.POTTY_ROOT ?? "../potty");
// `pnpm build:sdk` in Potty emits these modules.
const runtime = join(potty, "dist/runtime");
const { default: host } = (await import(
  join(runtime, "packages/sidecar/host.cjs")
)) as HostModule;
const { serveWeb } = (await import(
  join(runtime, "apps/web/server.mjs")
)) as WebModule;
const dir = await mkdtemp("/tmp/sh-proj-");
const root = join(dir, "test-project");
let manager: Manager | undefined;
let web: Gateway | undefined;
let app: PreviewServer | undefined;
let browser: Browser | undefined;
try {
  await mkdir(root);
  manager = host.connectProject(
    host.projectBinding(root, { stateRoot: join(dir, "state") }),
    { tasks: true, cleanOnly: true },
  );
  const shell = await manager.open(
    () => {},
    undefined,
    { mode: "clean" },
    { name: "Interactive" },
  );
  shell.send({ type: "input", text: "echo READY-$$\r" });
  const task = await manager.open(
    () => {},
    undefined,
    { mode: "clean" },
    {
      name: "Test suite",
      argv: [
        "/bin/sh",
        "-c",
        "seq 1 2050; echo 'failure at src/test.ts:14'; seq 2052 2100; exit 7",
      ],
      capture: true,
    },
  );
  await task.detach();
  const served = await servePreview(resolve("target/project"));
  app = served.server;
  const { url } = served;
  web = await serveWeb(manager, {
    root,
    profile: { mode: "clean" },
    allowTasks: true,
    appOrigin: url,
  });
  browser = await launchBrowser();
  let locator = "";
  for (const width of [1280, 360]) {
    const page: Page = await browser.newPage({
      viewport: { width, height: 780 },
    });
    const errors: string[] = [];
    page.setDefaultTimeout(7500);
    page.on("pageerror", (error) => errors.push(error.message));
    const click = (name: string | RegExp) =>
      page.getByRole("button", { name }).click();
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", {
        value: {
          writeText: (text: string) => {
            window.copied = text;
            return Promise.resolve();
          },
        },
      });
    });
    await page.goto(url);
    const field = page.getByLabel("Private loopback link");
    await field.fill(web.url);
    await click("Connect to project");
    await click(/Interactive/);
    await page
      .locator('[aria-label="Terminal screen"]')
      .filter({ hasText: "READY-" + shell.pid })
      .waitFor({ state: "attached" });
    const watched: SessionRow | undefined = (await manager.list()).find(
      (row) => row.id === shell.id,
    );
    assert.ok(watched);
    assert.equal(watched.observers, 1);
    assert.equal(watched.attached, true);
    assert.ok(
      await page.getByRole("button", { name: "In use elsewhere" }).isDisabled(),
    );
    if (width < 680) await click(/All sessions/);
    await click("Failed only");
    await click(/Test suite/);
    await page.getByText("1–100 of 2100").waitFor();
    assert.equal(await page.locator(".job-line").count(), 100);
    await click("Next");
    await page.getByText("101–200 of 2100").waitFor();
    await page.getByLabel("Filter output").fill("FAILURE");
    await page.getByText("failure at src/test.ts:14").waitFor();
    assert.equal(await page.locator(".job-line").count(), 1);
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    );
    assert.ok(
      await page.evaluate(
        () =>
          localStorage.length === 0 &&
          sessionStorage.length === 0 &&
          !location.hash,
      ),
    );
    await click("Copy link to line 2051");
    await page.getByText("Link to line 2051 copied").waitFor();
    locator = (await page.evaluate(() => window.copied)) ?? "";
    assert.ok(locator === url + "/#job/" + task.id + "/2051");
    assert.deepEqual(errors, []);
    await click("Disconnect");
    await field.waitFor();
    assert.equal(await field.inputValue(), "");
    await page.close();
    console.log("Project watch and retained failure passed at", width);
  }
  await shell.detach();
  const next = await browser.newPage({ viewport: { width: 360, height: 780 } });
  next.setDefaultTimeout(9500);
  await next.goto(locator);
  await next.getByLabel("Private loopback link").fill(web.url);
  await next.getByRole("button", { name: "Connect to project" }).click();
  const target = next.locator('.job-line[data-target="true"]');
  await target.waitFor();
  assert.match(await target.innerText(), /failure at src/);
  assert.ok(
    await target.evaluate((el) => {
      const row = el.getBoundingClientRect();
      const area = el.parentElement!.getBoundingClientRect();
      return row.top >= area.top && row.bottom <= area.bottom;
    }),
  );
  assert.equal((await manager.list())[0]?.attached, false);
  await next.getByRole("button", { name: /All sessions/ }).click();
  await next.getByRole("button", { name: /Interactive/ }).click();
  await next.getByRole("button", { name: "Take control" }).click();
  await next.getByText("Controlling", { exact: true }).waitFor();
  const input = next.getByLabel("Potty terminal input");
  await input.pressSequentially("echo BACK-$$");
  await input.press("Enter");
  await next
    .locator('[aria-label="Terminal screen"]')
    .filter({ hasText: "BACK-" + shell.pid })
    .waitFor({ state: "attached" });
  await next.getByRole("button", { name: "Release control" }).click();
  await next
    .locator(".potty-terminal [role=status]")
    .filter({ hasText: "watching" })
    .waitFor();
  const current = (await manager.list())[0];
  assert.ok(current);
  assert.equal(current.attached, false);
  assert.equal(current.pid, shell.pid);
  await next.close();
  console.log(
    "New client opened the exact retained line and released control of the same PTY",
  );
} finally {
  await browser?.close();
  await web?.close();
  await app?.close();
  await manager?.close();
  await rm(dir, { recursive: true, force: true });
}
