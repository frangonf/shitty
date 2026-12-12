// Disposable foreground project only. Never read a saved link or connect to a user's manager.
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { resolve, join } from "node:path";
import { createRequire } from "node:module";
import { preview } from "vite";

const potty = resolve(process.env.POTTY_ROOT ?? "../potty");
const { chromium } = createRequire(join(potty, "package.json"))(
  "playwright-core",
);
const { default: host } = await import(
  join(potty, "packages/sidecar/host.cjs")
);
const { serveWeb } = await import(join(potty, "apps/web/server.mjs"));
const dir = await mkdtemp("/tmp/sh-proj-");
const root = join(dir, "test-project");
let manager, web, app, browser;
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
  app = await preview({
    configFile: false,
    build: { outDir: resolve("target/project") },
    preview: { host: "127.0.0.1", port: 0 },
  });
  const url = "http://127.0.0.1:" + app.httpServer.address().port;
  web = await serveWeb(manager, {
    root,
    profile: { mode: "clean" },
    allowTasks: true,
    appOrigin: url,
  });
  browser = await chromium.launch({
    executablePath: process.env.CHROME,
    args: ["--no-proxy-server"],
  });
  let locator;
  for (const width of [1280, 360]) {
    const page = await browser.newPage({ viewport: { width, height: 780 } });
    const errors = [];
    page.setDefaultTimeout(7500);
    page.on("pageerror", (error) => errors.push(error.message));
    const click = (name) => page.getByRole("button", { name }).click();
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", {
        value: {
          writeText: async (text) => {
            window.copied = text;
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
    const watched = (await manager.list()).find((row) => row.id === shell.id);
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
    locator = await page.evaluate(() => window.copied);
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
      const area = el.parentElement.getBoundingClientRect();
      return row.top >= area.top && row.bottom <= area.bottom;
    }),
  );
  assert.equal((await manager.list())[0].attached, false);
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
