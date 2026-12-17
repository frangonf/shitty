// Private integration test. Serve the built guest on a temporary loopback port.
import { strict as assert } from "node:assert";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { preview } from "vite";
const potty = resolve(process.env.POTTY_ROOT ?? "../potty");
const { chromium } = createRequire(resolve(potty, "package.json"))(
  "playwright-core",
);
const browser = await chromium.launch({
  executablePath: process.env.CHROME,
  args: ["--no-proxy-server"],
});
let server;
try {
  server = await preview({
    configFile: false,
    build: { outDir: resolve("target/potty") },
    preview: { host: "127.0.0.1", port: 0 },
  });
  const url = "http://127.0.0.1:" + server.httpServer.address().port;
  for (const width of [1350, 360]) {
    const page = await browser.newPage({ viewport: { width, height: 780 } });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const click = (name) =>
      page.getByRole("button", { name, exact: true }).click();
    const input = page.getByRole("textbox", { name: "Guest command" });
    async function run(value) {
      const next = await page.locator(".reader article").count();
      await input.fill(value);
      await input.press("Enter");
      await page
        .locator(".reader article")
        .nth(next)
        .waitFor({ state: "attached" });
    }
    const output = (text) =>
      page
        .locator(".reader [data-output-line]")
        .filter({ hasText: text })
        .first()
        .waitFor();
    page.setDefaultTimeout(30000);
    await page.goto(url);
    const grid = page.locator('.reader [role="grid"]');
    const keys = page.getByRole("textbox", { name: "Live terminal input" });
    const last = page.locator(".reader article").last();
    const exit = async (code = 0) => {
      await input.waitFor();
      await last.getByText("exit " + code, { exact: true }).waitFor();
    };
    const screenContains = async (text) => {
      await grid.filter({ hasText: text }).waitFor();
      assert.equal(await page.locator(".reader canvas").count(), 0);
    };
    await run("top");
    await screenContains("Load average");
    await screenContains("COMMAND");
    const nextFrame = async (after) =>
      page.waitForFunction((previous) => {
        const current = document
          .querySelector(".reader")
          .shadowRoot.querySelector("[role=grid]");
        return current && Number(current.dataset.sequence) > Number(previous);
      }, after);
    await nextFrame(await grid.getAttribute("data-sequence"));
    if (width < 600) {
      assert.equal(await grid.getAttribute("aria-colcount"), "80");
      await click("80 cols");
      await page
        .locator('.reader [role="grid"]:not([aria-colcount="80"])')
        .waitFor();
      await click("q");
    } else {
      await page.keyboard.press("q");
    }
    await exit();
    await last.getByText(/Final screen/).waitFor();
    await run("vi /tmp/edited");
    await grid.locator('[role="gridcell"]').first().waitFor();
    assert.ok(
      await grid.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const bounds = el
          .closest('[aria-label="ShittyUI conversation"]')
          .getBoundingClientRect();
        return r.top >= bounds.top - 1 && r.bottom <= bounds.bottom + 1;
      }),
      "New live grid must be visible after a long result",
    );
    await keys.press("i");
    await page.keyboard.type("edited-in-vi");
    await screenContains("edited-in-vi");
    const cursorAt = async (column) =>
      page.waitForFunction((x) => {
        const cursor = document
          .querySelector(".reader")
          .shadowRoot.querySelector("[data-vt-cursor]");
        return cursor?.style.gridColumnStart === String(x);
      }, column);
    // vi moves the cursor back one column when it consumes Escape.
    await cursorAt(13);
    await keys.press("Escape");
    await cursorAt(12);
    // This is user input to vi. Only the PTY exit ends the job.
    await page.keyboard.type(":wq");
    await keys.press("Enter");
    await exit();
    await run("cat /tmp/edited");
    await exit();
    await output("edited-in-vi");
    // Exercise VT state transitions without an application or a shell prompt.
    await run(
      [
        "printf 'primary\\033[?1049h\\033[2J\\033[?25l\\033[3;5H\\033[31mSECOND-SCREEN\\033[0m'",
        "read answer",
        "printf '\\033[2J\\033[H:wq\\033[?25h'",
        "read answer",
        "printf '\\033[?1049l-back-on-primary'",
        "read answer",
        "exit 7",
      ].join("; "),
    );
    const alt = page.getByRole("grid", {
      name: "Live alternate-screen terminal",
    });
    await alt
      .locator('[data-vt-row="2"] [aria-colindex="5"]')
      .filter({ hasText: "SECOND-SCREEN" })
      .waitFor();
    assert.equal(await alt.locator("[data-vt-cursor]").count(), 0);
    await click("Enter");
    await alt.locator("[data-vt-cursor]").waitFor();
    assert.doesNotMatch(await alt.innerText(), /SECOND-SCREEN/);
    await click("Enter");
    const primary = page.getByRole("grid", {
      name: "Live primary-screen terminal",
    });
    await primary.filter({ hasText: "primary-back-on-primary" }).waitFor();
    await click("Enter");
    await exit(7);
    const restored = await last.locator("pre").textContent();
    assert.match(restored, /back-on-primary/);
    assert.doesNotMatch(restored, /SECOND-SCREEN/);
    // Rapid input stays ordered. DECCKM changes the left-arrow encoding.
    await run(
      [
        "saved=$(stty -g); stty raw -echo",
        "printf '\\033[?1hRAW-READY'",
        'keys=$(dd bs=1 count=8 2>/dev/null); stty "$saved"',
        '[ "$keys" = "$(printf \'\\033:wq\\r\\033OD\')" ]',
      ].join("; "),
    );
    await screenContains("RAW-READY");
    await keys.press("Escape");
    await page.keyboard.type(":wq");
    await keys.press("Enter");
    await keys.press("ArrowLeft");
    await exit();
    // Ask the terminal for SGR mouse reports and check the exact cell in the guest.
    await run(
      [
        "saved=$(stty -g); stty raw -echo",
        "printf '\\033[?1000h\\033[?1006hMOUSE'",
        'report=$(dd bs=1 count=9 2>/dev/null); stty "$saved"',
        "printf '\\033[?1000l\\033[?1006l'",
        '[ "$report" = "$(printf \'\\033[<0;3;2M\')" ]',
      ].join("; "),
    );
    await screenContains("MOUSE");
    const cell = await grid.evaluate((el) => {
      const bounds = el.getBoundingClientRect();
      return {
        x: (2.5 * bounds.width) / Number(el.ariaColCount),
        y: (1.5 * bounds.height) / Number(el.ariaRowCount),
      };
    });
    await grid.click({ position: cell });
    await exit();
    await run("watch -n 1 date");
    await screenContains("Every");
    await click("Ctrl+C");
    await exit(130);
    await run("sh -i");
    await grid.locator('[role="gridcell"]').first().waitFor();
    await page.keyboard.type("cat /tmp/edited");
    await keys.press("Enter");
    await screenContains("edited-in-vi");
    await click("Terminal");
    await page
      .locator(".terminal pre")
      .filter({ hasText: "edited-in-vi" })
      .waitFor({ state: "attached" });
    await page.locator(".terminal textarea").first().focus();
    await page.keyboard.type("echo from-potty > /tmp/note");
    await page.keyboard.press("Enter");
    await click("ShittyUI");
    await screenContains("edited-in-vi");
    await keys.press("Control+d");
    await exit();
    await run("cat /tmp/note");
    await output("from-potty");
    await run("seq 1 100 > /tmp/lines; less /tmp/lines");
    await screenContains("/tmp/lines");
    const firstRow = grid.locator('[data-vt-row="0"]');
    await firstRow.filter({ hasText: /^1\s*$/ }).waitFor();
    await keys.press("Space");
    await firstRow.filter({ hasText: /^\d{2}/ }).waitFor();
    await keys.press("q");
    await exit();

    await run("cd /tmp\nname='shared state'");
    await exit();
    await run('echo "$name"; pwd');
    await output("shared state");
    await output("/tmp");
    await run("false");
    await exit(1);
    await run("echo $?");
    await exit();
    await last
      .locator("[data-output-line]")
      .filter({ hasText: /^1$/ })
      .waitFor();
    await run("ls -la /");
    await exit();
    await last
      .locator("[data-output-line]")
      .filter({ hasText: /usr$/ })
      .waitFor();
    await run("seq 1 100");
    await exit();
    assert.equal(await last.locator("[data-output-line]").count(), 6);
    assert.equal(await last.getByText("Copy output").count(), 0);
    const actions = last.getByRole("button", { name: "Result actions" });
    await actions.click();
    await last.getByRole("searchbox").fill("99");
    assert.equal(await last.locator("[data-output-line]").count(), 1);
    assert.equal(await last.locator("[data-output-line]").innerText(), "99");
    assert.ok(
      await last.locator("[data-output-line]").evaluate((line) => {
        const bounds = line
          .closest('[aria-label="ShittyUI conversation"]')
          .getBoundingClientRect();
        const rect = line.getBoundingClientRect();
        return rect.top >= bounds.top && rect.bottom <= bounds.bottom + 1;
      }),
      "The filtered line must be visible below the result actions",
    );
    await last.getByRole("button", { name: "Pin result" }).click();
    await actions.click();
    await last.getByText("Show 94 more lines").click();
    assert.equal(await last.locator("[data-output-line]").count(), 100);
    await last.getByRole("button", { name: "Collapse output" }).click();
    await last
      .getByRole("button", { name: "Edit command at the live prompt" })
      .click();
    assert.equal(await input.inputValue(), "seq 1 100");
    await input.fill("draft");
    await input.press("ArrowUp");
    assert.equal(await input.inputValue(), "seq 1 100");
    await input.press("ArrowDown");
    assert.equal(await input.inputValue(), "draft");
    await input.press("Control+r");
    const search = page.getByRole("searchbox", {
      name: "Search commands and output",
    });
    await search.waitFor();
    await click("pinned");
    assert.equal(
      await page.getByRole("button", { name: "Unpin result" }).count(),
      1,
    );
    await search.fill("64");
    await search.press("Enter");
    await last.locator('[data-output-line="63"]').waitFor();
    assert.equal(await input.inputValue(), "draft");
    await page.getByRole("button", { name: /^\d+ failed$/ }).click();
    await search.fill("false");
    const failed = page.locator('[aria-label="Command history"]');
    await failed.getByText("false", { exact: true }).waitFor();
    // "false" is listed before the deferred filter settles.
    await failed
      .getByRole("heading", { name: "History · 1", exact: true })
      .waitFor();
    assert.equal(
      await failed.getByRole("button", { name: "Pin result" }).count(),
      1,
    );
    await failed.getByRole("button", { name: "Edit" }).click();
    assert.equal(await input.inputValue(), "false");
    await click("Restore draft");
    assert.equal(await input.inputValue(), "draft");
    await run("sleep 20");
    await keys.waitFor();
    await click("Ctrl+C");
    await exit(130);
    await run('echo "$name"; pwd');
    await exit();
    assert.match(await last.innerText(), /shared state/);
    await run("sleep 30");
    await click("End shell");
    await click("End now");
    await last.getByText("Shell stopped", { exact: true }).waitFor();
    await run("echo finished");
    await output("finished");

    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    );
    assert.deepEqual(errors, []);
    await page.close();
    console.log("Potty and ShittyUI shared guest passed at width", width);
  }
} finally {
  await browser.close();
  await server?.close();
}
