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
        "seq 1 2000; echo 'failure at src/test.ts:14'; exit 7",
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
  for (const width of [1280, 360]) {
    const page = await browser.newPage({ viewport: { width, height: 780 } });
    const errors = [];
    page.setDefaultTimeout(7500);
    page.on("pageerror", (error) => errors.push(error.message));
    const click = (name) => page.getByRole("button", { name }).click();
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
    if (width < 680) await click(/All sessions/);
    await click("Failed only");
    await click(/Test suite/);
    await page.getByText("1–100 of 2001").waitFor();
    assert.equal(await page.locator(".job-line").count(), 100);
    await click("Next");
    await page.getByText("101–200 of 2001").waitFor();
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
    assert.deepEqual(errors, []);
    await click("Disconnect");
    await field.waitFor();
    assert.equal(await field.inputValue(), "");
    await page.close();
    console.log("Project watch and retained failure passed at", width);
  }
  await shell.detach();
} finally {
  await browser?.close();
  await web?.close();
  await app?.close();
  await manager?.close();
  await rm(dir, { recursive: true, force: true });
}
