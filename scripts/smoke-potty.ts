// Private integration test. Serve the built guest on a temporary loopback port.
import { strict as assert } from "node:assert";
import { resolve } from "node:path";
import type { PreviewServer } from "vite";

import { launchBrowser, servePreview } from "./smoke-browser.ts";

const browser = await launchBrowser();
let server: PreviewServer | undefined;
try {
  const served = await servePreview(resolve("target/potty"));
  server = served.server;
  const { url } = served;
  for (const width of [1350, 360]) {
    const page = await browser.newPage({
      viewport: { width, height: 780 },
      deviceScaleFactor: width < 600 ? 2 : 1,
    });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const click = (name: string) =>
      page.getByRole("button", { name, exact: true }).click();
    const openPanel = async () => {
      await click("Terminal");
      await page.locator(".terminal canvas").waitFor();
      assert.equal(
        await page
          .locator(".reader")
          .evaluate((el) => el.getClientRects().length),
        0,
        "The hidden reader must release its space before the terminal measures the PTY",
      );
    };
    const input = page.getByRole("textbox", { name: "Guest command" });
    async function run(value: string) {
      const next = await page.locator(".reader article").count();
      await input.fill(value);
      await input.press("Enter");
      await page
        .locator(".reader article")
        .nth(next)
        .waitFor({ state: "attached" });
    }
    const output = (text: string) =>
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
    const screenContains = async (text: string) => {
      await grid.filter({ hasText: text }).waitFor();
      assert.equal(await page.locator(".reader canvas").count(), 0);
    };
    const capture = page.getByRole("checkbox", { name: "Capture output" });
    await capture.waitFor();
    assert.equal(await capture.isChecked(), false);
    assert.equal(page.workers().length, 1);
    const worker = page.workers()[0]!;
    await run("printf 'uncaptured-%s\\n' example");
    await exit();
    await last.getByText("Capture was off.").waitFor();
    assert.equal(await last.locator("[data-output-line]").count(), 0);
    await openPanel();
    await page
      .locator(".terminal pre")
      .filter({ hasText: "uncaptured-example" })
      .waitFor({ state: "attached" });
    await click("ShittyUI");
    await capture.check();
    await run("printf '\\033[31mred\\033[0m'");
    await exit();
    await last.getByText(/could not be captured as plain text/).waitFor();
    assert.doesNotMatch(await last.innerText(), /uncaptured-example/);
    await run("true");
    await exit();
    await last.getByText("No output.").waitFor();
    await run('printf "WAIT-FOR-TEXT"; read answer; test "$answer" = "界-ok"');
    await screenContains("WAIT-FOR-TEXT");
    await keys.evaluate((element) => {
      const field = element as HTMLTextAreaElement;
      // Repeats from a previously held key cannot become a new press.
      field.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "x",
          code: "KeyX",
          repeat: true,
          bubbles: true,
        }),
      );
      field.dispatchEvent(
        new CompositionEvent("compositionstart", { bubbles: true }),
      );
      field.value = "界";
      field.dispatchEvent(
        new CompositionEvent("compositionend", { data: "界", bubbles: true }),
      );
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", "-ok");
      field.dispatchEvent(
        new ClipboardEvent("paste", {
          clipboardData,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await click("Enter");
    await exit();
    await run("top");
    await screenContains("Load average");
    await screenContains("COMMAND");
    const nextFrame = async (after: string | null) =>
      page.waitForFunction((previous) => {
        const current = document
          .querySelector(".reader")
          ?.shadowRoot?.querySelector<HTMLElement>("[role=grid]");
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
    await last.getByText(/could not be captured as plain text/).waitFor();
    await run("vi /tmp/edited");
    await grid.locator('[role="gridcell"]').first().waitFor();
    assert.ok(
      await grid.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const bounds = el
          .closest('[aria-label="ShittyUI conversation"]')!
          .getBoundingClientRect();
        return r.top >= bounds.top - 1 && r.bottom <= bounds.bottom + 1;
      }),
      "New live grid must be visible after a long result",
    );
    await keys.press("i");
    await page.keyboard.type("edited-in-vi");
    await screenContains("edited-in-vi");
    const cursorAt = async (column: number) =>
      page.waitForFunction((x) => {
        const cursor = document
          .querySelector(".reader")
          ?.shadowRoot?.querySelector<HTMLElement>("[data-vt-cursor]");
        return cursor?.style.gridColumnStart === String(x);
      }, column);
    // vi moves the cursor back one column when it consumes Escape.
    await cursorAt(13);
    await keys.press("Escape");
    await cursorAt(12);
    // This is user input to vi. The shell reports when vi returns.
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
        "(exit 7)",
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
    await last.getByText(/could not be captured as plain text/).waitFor();
    assert.equal(await last.locator("[data-output-line]").count(), 0);
    // The guest owns one PTY while the DOM view and PottyPanel trade places.
    // Probe the two image planes independently of selectable screen text.
    await run(
      [
        "printf '\\033[?1049h\\033[?25l\\033[?2026h\\033[H\\033_Ga=T,q=2,i=21,s=1,v=1,c=2,r=1,C=1,z=-1;/wAA/w==\\033\\134TEXT\\033_Ga=T,q=2,i=22,s=1,v=1,c=2,r=1,C=1;AAD//w==\\033\\134\\033[?2026l'",
        "read one",
        "printf '\\033_Ga=f,i=21,q=2,r=1,s=1,v=1,X=1;AP8A/w==\\033\\134\\033[3;1HEDITED'",
        "read two",
        "printf '\\033_Ga=d,d=I,i=21,q=2\\033\\134\\033_Ga=d,d=I,i=22,q=2\\033\\134\\033[?25h\\033[?1049l'",
      ].join("; "),
    );
    const pixel = (layer: "below" | "above", x: number) =>
      page
        .locator('.reader [data-image-plane="' + layer + '"]')
        .evaluate((node, x) => {
          const canvas = node as HTMLCanvasElement;
          const grid = canvas.parentElement!.querySelector('[role="grid"]')!;
          const w = canvas.width / Number(grid.ariaColCount);
          const h = canvas.height / Number(grid.ariaRowCount);
          return Array.from(
            canvas
              .getContext("2d")!
              .getImageData(Math.floor(x * w), Math.floor(h / 2), 1, 1).data,
          );
        }, x);
    await alt.filter({ hasText: "TEXT" }).waitFor();
    assert.deepEqual(await pixel("below", 1), [255, 0, 0, 255]);
    assert.deepEqual(await pixel("above", 5), [0, 0, 255, 255]);
    assert.equal(
      await alt.evaluate((el) => getComputedStyle(el).backgroundColor),
      "rgba(0, 0, 0, 0)",
    );
    await openPanel();
    await page
      .locator(".terminal pre")
      .filter({ hasText: "TEXT" })
      .waitFor({ state: "attached" });
    await page.locator(".terminal textarea").first().press("Enter");
    await page
      .locator(".terminal pre")
      .filter({ hasText: "EDITED" })
      .waitFor({ state: "attached" });
    await click("ShittyUI");
    await alt.filter({ hasText: "EDITED" }).waitFor();
    assert.deepEqual(await pixel("below", 1), [0, 255, 0, 255]);
    assert.deepEqual(await pixel("above", 5), [0, 0, 255, 255]);
    assert.equal(page.workers().length, 1);
    assert.equal(page.workers()[0], worker);
    await click("Enter");
    await exit();
    assert.equal(await page.locator(".reader canvas").count(), 0);
    await last.getByText(/could not be captured as plain text/).waitFor();
    assert.equal(await last.locator("[data-output-line]").count(), 0);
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
    // Confirm the live DOM consumer and guest agree on physical pixels even
    // when several positions share the same cell.
    await run(
      [
        "saved=$(stty -g); stty -echo",
        "printf '\\033[2J\\033[H\\033[?1000h\\033[?1006h\\033[?1016h\\033[16tPIXEL-CHECK'",
        "IFS= read -r line",
        'stty "$saved"',
        "printf '\\033[?1016l\\033[?1006l\\033[?1000l\\033[2J\\033[HBYTES='",
        "printf '%s' \"$line\" | od -An -tx1 -v | tr -d ' \\n'",
        "printf '!'",
        "read done",
      ].join("; "),
    );
    await screenContains("PIXEL-CHECK");
    await grid.scrollIntoViewIfNeeded();
    const point = await grid.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      const cols = Number(el.ariaColCount),
        rows = Number(el.ariaRowCount);
      const w = Math.round((rect.width / cols) * devicePixelRatio),
        h = Math.round((rect.height / rows) * devicePixelRatio);
      const x = Math.ceil(rect.left) + 13,
        y = Math.ceil(rect.top) + 15;
      // Ghostty encodes physical pixels from zero and ordinary cells from one.
      const px = Math.floor(((x - rect.left) * cols * w) / rect.width);
      const py = Math.floor(((y - rect.top) * rows * h) / rect.height);
      return { x, y, px, py, w, h };
    });
    await page.mouse.click(point.x, point.y);
    await keys.press("Enter");
    await grid.filter({ hasText: /BYTES=[\da-f\s]+!/ }).waitFor();
    const bytes = (await grid.textContent())!
      .match(/BYTES=([\da-f\s]+)!/)![1]!
      .replace(/\s/g, "");
    const report = "\x1b[<0;" + point.px + ";" + point.py;
    assert.equal(
      Buffer.from(bytes, "hex").toString(),
      "\x1b[6;" + point.h + ";" + point.w + "t" + report + "M" + report + "m",
    );
    await keys.press("Enter");
    await exit();
    await run("watch -n 1 date");
    await screenContains("Every");
    await click("Ctrl+C");
    await exit(130);
    await run("sh -i");
    await grid.locator('[role="gridcell"]').first().waitFor();
    // A smaller viewport can move an earlier marker into scrollback. Check
    // fresh output and the same nested shell's private state in both views.
    await page.keyboard.type(
      'pid=$$; saved=$(cat /tmp/edited); echo nested-"$saved"',
    );
    await keys.press("Enter");
    await screenContains("nested-edited-in-vi");
    await openPanel();
    const panel = page.locator(".terminal pre");
    await page.locator(".terminal textarea").first().focus();
    await page.keyboard.type(
      'test "$pid" = "$$" && echo from-potty > /tmp/note && echo panel-"$saved"',
    );
    await page.keyboard.press("Enter");
    await panel
      .filter({ hasText: "panel-edited-in-vi" })
      .waitFor({ state: "attached" });
    await click("ShittyUI");
    await keys.focus();
    await page.keyboard.type('test "$pid" = "$$" && echo back-"$saved"');
    await keys.press("Enter");
    await screenContains("back-edited-in-vi");
    assert.deepEqual(page.workers(), [worker]);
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
    await run("ls -la --color=never /");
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
          .closest('[aria-label="ShittyUI conversation"]')!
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
    assert.equal(page.workers()[0], worker);
    const stopped = worker.waitForEvent("close", { timeout: 10000 });
    await click("End now");
    await stopped;
    await last.getByText("Guest stopped", { exact: true }).waitFor();
    assert.equal(await input.count(), 0);
    await click("Start fresh guest");
    await capture.check();
    await run("test ! -f /tmp/edited && pwd");
    await exit();
    await output("/work");
    await run("echo finished");
    await output("finished");
    await run("exit 7");
    await last.getByText("Outcome unknown", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Start fresh guest" }).waitFor();
    assert.equal(await input.count(), 0);
    await output("finished");
    await click("Start fresh guest");
    await capture.check();
    // The guest shell can exit *between* submissions. Retain the successful result.
    await run('outer=$$; (sleep 1; kill -HUP "$outer") &');
    await exit();
    await last.getByText(/multiple writers/).waitFor();
    await page.getByRole("button", { name: "Start fresh guest" }).waitFor();
    await last.getByText("exit 0", { exact: true }).waitFor();
    assert.equal(await input.count(), 0);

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
