import assert from "node:assert/strict";
import { resolve } from "node:path";
import { readFile, writeFile } from "node:fs/promises";
import { launchBrowser, servePreview } from "./smoke-browser.ts";

const browser = await launchBrowser();
try {
  const { server, url } = await servePreview(resolve("target/potty"));
  let stopped = false;
  try {
    const context = await browser.newContext({
      isMobile: true,
      hasTouch: true,
      viewport: { width: 360, height: 720 },
    });
    let page = await context.newPage();
    const click = async (name: string) =>
      page.getByRole("button", { name, exact: true }).click();
    const run = async (command: string, result: string) => {
      const editor = page.getByRole("textbox", { name: "Guest command" });
      await editor.fill(command);
      await editor.press("Enter");
      await page
        .locator(".reader [data-output-line]")
        .filter({ hasText: result })
        .waitFor();
    };
    await page.goto(url);
    const capture = () =>
      page.getByRole("checkbox", { name: "Capture output" });
    await capture().check();
    await run("printf 'guest-%s' secret | tee /tmp/note", "guest-secret");
    assert.equal(
      await page.evaluate(
        async () => (await navigator.serviceWorker.getRegistrations()).length,
      ),
      0,
    );
    await click("Guest settings");
    await page.getByLabel("Add captured output").selectOption({ index: 1 });
    const text = page.getByLabel("Text to save");
    assert.match(await text.inputValue(), /guest-secret/);
    await text.fill("Reviewed excerpt <b>safe</b>");
    const saving = page.waitForEvent("download");
    await click("Download reviewed results");
    const download = await saving;
    const saved = await readFile(await download.path());
    assert.doesNotMatch(saved.toString(), /secret|printf|tmp\/note/);
    await download.delete();
    assert(
      await page
        .locator("dialog")
        .evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
    );
    await click("Save for offline use");
    await page.getByRole("button", { name: "Remove offline copy" }).waitFor();
    const files = await page.evaluate(
      async () =>
        (await caches.keys()).filter((key) => key.startsWith("shittyui-guest-"))
          .length,
    );
    assert.equal(files, 1);
    // Evict that copy and publish a new build while another tab still uses the
    // old worker. Saving must end with advice, then work after following it.
    const other = await context.newPage();
    await other.goto(url);
    await page.evaluate(async () => {
      for (const name of await caches.keys()) await caches.delete(name);
    });
    const worker = resolve("target/potty/guest-cache.js");
    const script = await readFile(worker, "utf8");
    const revision = /[\da-f]{64}/.exec(script)![0];
    await writeFile(worker, script.replace(revision, "0".repeat(64)));
    await click("Close");
    await click("Guest settings");
    await click("Save for offline use");
    await page.getByText("Close other guest tabs").waitFor();
    await other.close();
    await page.reload();
    await click("Guest settings");
    await click("Save for offline use");
    await page.getByRole("button", { name: "Remove offline copy" }).waitFor();
    assert.deepEqual(await page.evaluate(() => caches.keys()), [
      "shittyui-guest-" + "0".repeat(64),
    ]);
    // Drop the page and the server. No worker, browser cache or live tab
    // should be able to supply a response from the network on restart.
    await page.close();
    await server.close();
    stopped = true;
    await context.setOffline(true);
    page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send("Network.clearBrowserCache");
    const response = await page.goto(url);
    assert(response?.fromServiceWorker());
    await capture().waitFor();
    assert.equal(await capture().isChecked(), false);
    assert.doesNotMatch(await page.locator("body").innerText(), /guest-secret/);
    await capture().check();
    await run("test ! -f /tmp/note && printf 'fresh-%s' guest", "fresh-guest");
    await click("Guest settings");
    const picker = page.getByLabel("Open results file");
    const file = { name: "results.json", mimeType: "application/json" };
    await picker.setInputFiles({ ...file, buffer: Buffer.from("{}") });
    await page
      .getByText("Choose a valid guest results file up to 256 KiB.")
      .waitFor();
    await picker.setInputFiles({ ...file, buffer: saved });
    await page
      .getByText("Reviewed excerpt <b>safe</b>", { exact: true })
      .waitFor();
    assert.equal(await page.locator(".guest-results pre b").count(), 0);
    assert.equal(await page.locator(".reader article").count(), 1);
    assert.equal(
      await page
        .getByRole("textbox", { name: "Guest command", includeHidden: true })
        .inputValue(),
      "",
    );
    await click("Close imported results");
    await click("Remove offline copy");
    await page.getByRole("button", { name: "Save for offline use" }).waitFor();
    assert.deepEqual(await page.evaluate(() => caches.keys()), []);
    assert.equal(
      await page.evaluate(
        async () => (await navigator.serviceWorker.getRegistrations()).length,
      ),
      0,
    );
    await context.close();
    console.log(
      "Offline guest starts clean with the network disabled and removes its cache",
    );
  } finally {
    if (!stopped) await server.close();
  }
} finally {
  await browser.close();
}
