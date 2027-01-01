# ShittyUI as a developer tool

**Direction for discussion · 12 December 2026**

A developer should be able to leave a running task, find the failed command on
a different device, inspect the relevant output and return to the same live
session. A tool builder should be able to offer that workflow without adopting
our SSH client, a particular agent or an entire terminal application.

## What we set out to do

The [original roadmap](https://github.com/frangonf/shitty/blob/525b2db/docs/roadmap.md)
asked whether touch, Gboard and command navigation could make shell work
materially better on a phone. The [conversation design](shitty-ui-conversation.md)
keeps the shell in charge of editing. The [live VT design](shitty-ui.md)
keeps the terminal engine in charge of the screen.

Keep that test. If someone can find, copy and act on a failure more easily
from their phone, the same interaction may help inside an editor panel or a
browser. Real Gboard, rotation and return from a running Pi session still need
[device acceptance](pi-mvp-acceptance.md).

## Where the ecosystem is going

| Evidence                                                                                                                                                                                                                                                                                                                                                       | Implication for ShittyUI                                                                                                                                                   |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The Unix [PTY](https://www.man7.org/linux/man-pages/man7/pty.7.html) lets an unmodified interactive program run under another process. [kitty shell integration](https://sw.kovidgoyal.net/kitty/shell-integration/) adds command navigation and [kittens](https://sw.kovidgoyal.net/kitty/kittens/custom/) can consume selected command output.               | Make a command result useful to other tools. Preserve the ordinary terminal when optional metadata is missing.                                                             |
| [kitty's keyboard protocol](https://sw.kovidgoyal.net/kitty/keyboard-protocol/) lets applications opt into richer behavior. [Remote control](https://sw.kovidgoyal.net/kitty/remote-control/) has a separate permission model.                                                                                                                                 | Negotiate small capabilities separately. Seeing a session should never imply control.                                                                                      |
| [libghostty](https://mitchellh.com/writing/libghostty-1-0) exposes a reusable terminal engine. [xterm.js](https://xtermjs.org/docs/guides/hooks/) offers parser hooks. [VS Code](https://code.visualstudio.com/docs/terminal/shell-integration) and [Warp](https://docs.warp.dev/terminal/blocks) already organize output around commands.                     | Let hosts keep their engine. The useful addition is a portable history, navigation and verification experience.                                                            |
| [Superlogical opened Rex to everyone on December 3](https://www.superlogical.com/updates/rex-available-to-everyone). Its [server](https://www.superlogical.com/rex/docs/what-is-rex) owns persistent sessions and exposes stable IDs, scripting and remote clients. [cmux](https://cmux.com/) also brings agent attention and programmable terminals together. | A list of remote agents is already a product category. Test whether a drop-in view of the underlying work solves a problem for those building similar tools.               |
| [Claude Code Remote Control](https://code.claude.com/docs/en/remote-control) supports phone handoff. Microsoft's [experimental Intelligent Terminal](https://github.com/microsoft/intelligent-terminal) uses ACP. [ACP tool calls](https://agentclientprotocol.com/protocol/tool-calls) already carry diffs and terminal references.                           | Use explicit agent events. Support inspection of a human shell command and an agent-launched job with the same interaction when their sources provide equivalent evidence. |
| In the [2026 Stack Overflow survey](https://survey.stackoverflow.co/2026/), 48% of respondents to the trust question chose easy verification as the condition for trusting AI output.                                                                                                                                                                          | Test a workflow where a developer can check a claim against the command, output, exit status and diff. This survey does not establish demand for our SDK.                  |

## Keep four kinds of evidence distinct

| The host has                                                   | What the UI can honestly show                                                             | What remains unknown                                                              |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Only a decoded screen, including Mosh or a Potty observer      | A live grid. Keep cursor-addressed regions and alternate screens rigid.                   | Which command produced a line, erased output, exit results and agent intent.      |
| Shell lifecycle, working directory and captured logical output | Addressable commands, search, line copy, reflow, timing, truncation and known exit codes. | Whether a tool achieved its objective. A zero exit can still hide a skipped test. |
| A program's self-reported status                               | A waiting or progress indicator scoped to that program and session.                       | Whether the requester is genuine or the operation is authorized.                  |
| A host job result or a structured Pi or ACP event              | The reported job outcome, diff, tool call or request, attributed to the source.           | Whether unrelated shell output belongs to the task. Require an explicit link.     |

For example, a test runner may print a green summary and then fail during
cleanup. Show the real exit status beside the captured lines. If an agent
claims success while a linked job failed, retain both facts. If the job ID
is missing, keep the records separate.

A dashboard and a paragraph can both hide the cursor. ShittyUI preserves
the whole decoded grid in either case. Keep
the core regression suite focused on repaint, progress lines, nested shells,
Unicode, resize, alternate screens, truncated output and interrupted streams.
Avoid per-program prompt patterns or inferring approvals from terminal text.

### A concrete interoperability candidate

Evaluate the [Rex Program Status Protocol proposal, OSC 7501](https://www.superlogical.com/rex/docs/build/program-status)
before inventing a status extension. A program can identify a task as working,
blocked, idle, done or failed. A long-running agent can ask for attention
without ending its outer shell command. The spec defines record lifetime,
clearing, feature discovery and bounds. An implementation needs the complete
behavior, including discovery replies, before advertising support.

Treat reports as untrusted display hints. Validate them in the host, limit
resource use, scope records to the terminal, rate-limit notifications and
keep private text off the lock screen. Test missing and filtered reports
through multiplexers. A permission hint may open the relevant session.
Only an explicit request through a trusted agent channel can offer a
decision. Screen text never grants control.

Neither OSC 7501 nor ACP support has been added in this change.

## What developers can use today

- Run `mise run dev:reader` to compare two snapshots at
  [the independent React example](http://127.0.0.1:1422/). The example builds
  from the private core and React archives. See the [package guide](shittyui-extraction.md)
  for host boundaries, installation and review steps.

- Try the [experimental feed protocol](shitty-ui-protocol.md) using the
  recording, schemas and positive and negative test vectors.

- Run `VITE_SHITTYUI_PREVIEW=1 mise run dev:web` and choose **Preview ShittyUI**. The browser renders
  sample results with the actual conversation, search, pin, copy and collapse
  behavior. It has no shell or native sharing capability.
- The [semantic model](../src/shittyui/core/semanticSnapshot.ts) can decode and
  merge history without React, a DOM or Tauri. The [Rust producer](../src-tauri/src/blocks/mod.rs)
  owns the live feed. Completed items keep their identity in freeze order.
  The frontend checks IDs, item shapes, revisions and retained ranges.
- A [terminal host](../src/terminal/terminalHost.ts) supplies decoded frames,
  optional semantic updates, optional controls and optional sharing. Key
  each mounted workspace by its attachment. Discard its history cursor on
  a new attachment. A missing base triggers a full pull. Invalid data
  disables feed presentation while the grid stays available.
- The [Tauri adapter](../src/tauriTerminal.ts) implements that interface.
  Android integration, connection management and SSH stay in the application.
  The [read-only example](../src/ShittyUiPreview.tsx) shows how a React host
  can render completed results directly.

The live grid remains a Shitty host component. The command reader and
optional adapters have private package contracts. Independent producers,
production embedding, cross-device continuity and public distribution remain open.

The [sample transcript](../src/shittyui/fixtures/commands.json) doubles as
a contract fixture. A [Rust test](../src-tauri/tests/blocks.rs) produces
the same JSON through the real block store. A [Node test](../src/shittyui/core/commandReader.test.ts)
reads it without a browser or React. The browser preview renders the same
file. This tests serialization and consumption within one repository.

## Try a recording in a browser

Run `mise run dev:web` and open
[the standalone playground](http://127.0.0.1:1420/playground.html).
Use `mise run build:playground` for a standalone site. Serve
`target/playground/playground.html` from a static HTTP server
with the generated asset directory. Start with the failed test. Step
through the diff, the successful retry and the session end. Compare
**Phone width** with the full reader or switch themes mid-session.

Choose **Drop update** to omit a delta. The inspector shows the incoming
event while the reader stays on its last good revision. **Recover snapshot**
uses the complete recording to supply a fresh snapshot. **Edit recording**
accepts a local JSON array validated by the framework-free core. Search,
pins and collapse stay local. Copy requires a browser clipboard. This page
loads no native bridge and cannot submit shell input.

## Embed the React reader

The [example host](../src/shittyui/consumer/main.ts) installs the matching
core and React archives. Size the host and give each reader its own shadow
root to contain the compiled reset and theme. No host Tailwind build is needed.

```tsx
import { createRoot } from "react-dom/client";
import { ShittyUi } from "@shittyui/react";
import { readerStyles } from "@shittyui/react/styles";
import { decodeShittyUiSnapshot } from "@shittyui/core";

const root = createRoot(host.attachShadow({ mode: "open" }));
const snapshot = decodeShittyUiSnapshot(payload);
root.render(
  <>
    <style>{readerStyles}</style>
    <ShittyUi snapshot={snapshot} theme="light" />
  </>,
);
// Call root.unmount() when disposing this host.
```

Choose `dark` or `light` per instance. Override `--shittyui-accent`,
`--shittyui-background`, `--shittyui-panel` and `--shittyui-mono` on
the parent. The default `inherit` uses the surrounding Tailwind palette and
host terminal font. The renderer never changes the document theme.

Mount with a new key and fresh reading memory on attachment change. Search,
pin and collapse work locally. Supply callbacks only for authorized actions.
For example, pass `onCopy` for clipboard access. A rejected promise shows
an error. A host can supply `renderRunning` for a decoded live region,
returning the logical lines to show above its surface. Without that hook
the reader displays the producer's logical output.

## React, Web Components and a public contract

Keep the semantic decoder, history reconciliation and test vectors free of
framework imports. Keep React as the first interactive renderer. A framework
rewrite cannot recover facts lost upstream.

For the first plain HTML host, prototype a custom element around the same
renderer. Supply a session handle as a property, emit user intents as events,
and release subscriptions on detach. Keep credentials outside attributes and
DOM events. Test two concurrent instances, stylesheet isolation, keyboard
focus, IME composition, text selection and accessibility. A wrapper still
ships its renderer and requires explicit style and font packaging. Measure
incremental download size and startup time in the actual host before funding
a second renderer. See [custom elements](https://developer.mozilla.org/en-US/docs/Web/API/Web_components/Using_custom_elements)
and [React interoperability](https://react.dev/blog/2024/12/05/react-19#support-for-custom-elements).

A public protocol is warranted when independent implementations need the
same guarantees. Start with a read-only command result. Define session and
epoch identity, item ID, source, phase, logical lines, known or unknown exit,
truncation, revision and full resynchronization. Specify ordering, replay,
limits, version negotiation and handling of unknown capabilities. Keep
screen transport, process ownership and privileged actions separate. Reuse
existing shell and agent protocols where possible. Publish examples and
invalid fixtures before committing to a stable version.

## Run Potty and ShittyUI together

The [optional browser workspace](../src/shittyui/potty/App.tsx) starts one
Unkernel Linux guest and a persistent interactive shell per tab. It uses
the [Potty command shell SDK](https://github.com/frangonf/potty/blob/main/docs/external-sdk.md).
The demo has no host
terminal, file mounts, account credentials or guest network provider.
**Reloading discards the guest, files and history.**

Set `POTTY_MODULES` to a `node_modules` directory containing matching packed
`@potty/session` and `@potty/react` packages. Alternatively run `pnpm build:sdk`
in a Potty checkout at `../potty` or `POTTY_ROOT` after each update.
Both demos type-check against the selected SDK's public exports. Normal
checks use a [type fixture](../src/shittyui/potty/sdk/README.md).
The guest build uses `copyGuestAssets` from `@potty/session/assets` to install
the matching worker, WASM and notices under `target/potty/potty/`.
Replace the entire static build together when updating.

The normal app builds without the sibling checkout or either browser demo.
Its [job viewer](roadmap.md#potty-results-over-ssh) requests results through
the remote CLI only when you list jobs or open a captured result.
Keep the guest experiment local pending a distribution review.

1. Run `mise run dev:potty` on a trusted network. It serves the static build
   on port 5190 on all IPv4 interfaces. Use a JSPI-capable browser.
2. Select **Capture output** to keep plain text in the conversation.
   Run `cd /tmp`, then `pwd`. Try `name=world`, then `echo "hello $name"`.
   Press Enter to submit or Shift+Enter to add a line. Up and Down recall
   commands and restore the draft. The return arrow on a result stages a
   command for editing without running it. Use **Restore draft** or Escape
   to recover your previous text. Running the recalled command restores
   the draft automatically.
3. Run `seq 1 100`. Expand the middle of the output, or open **…** to
   filter it and copy just the matching lines. Pin useful results there.
   **History** or Ctrl+R searches commands and captured text. Enter opens
   the first match. A failed-command count opens failures directly.
4. Run `top`. Watch it redraw in HTML and press **q** to quit.
   **Terminal** opens Potty's renderer on the same PTY, even while idle.
   Switch back to **ShittyUI** to continue. Try `sh -i` to use a traditional
   nested shell and `exit` to return to the outer prompt.
5. Set `CHROME` to a Chromium executable and run `mise run test:potty`
   to repeat the integration tests with Playwright and a temporary loopback server.

### Offline guest and Android feasibility

The guest demo can boot from browser storage. Give the demo its own origin
at the root of a trusted HTTPS site or on localhost. A plain LAN address
doesn't offer service workers. On Android a local development server
forwarded to localhost can keep the experiment private.

Open **Guest settings** from the prompt icon. The panel reports WebAssembly
JSPI and worker support, including when startup fails. **Save for offline
use** opts this browser into a root-scoped service worker for this demo.
It saves only the static build manifest, including the SDK worker, notices
and both WASM modules. Each file must match its build digest. Close every
guest tab before using a new revision. A fresh tab starts with an empty
guest, no previous commands and capture off. **Remove offline copy**
unregisters this worker and deletes its caches. Reload the page before saving
again. The browser may also evict the files when space is low.

Run `mise run test:guest:offline` with the same SDK and Chromium settings
to test a mobile viewport. It stops the server, disables networking, clears
the HTTP cache and boots a fresh guest before checking removal. On Android,
check whether the target browser or WebView exposes the same capabilities,
whether the guest survives ordinary backgrounding and whether the OS
reclaims its worker under memory pressure. Returning via browser history
to a disposed guest requires a fresh start. No service worker, guest assets
or new Android permissions ship in the SSH app.

### Take selected results to another device

Enable capture before running a command. In **Guest settings**, choose
**Add captured output** and review each excerpt. Replace its label or
edit its text to remove sensitive values. **Download reviewed results**
writes an unencrypted JSON file. The file contains labels, edited text,
exit codes and truncation markers. Output may itself contain echoed
commands, names, credentials or other sensitive material.

On another guest use **Open results file** to read those excerpts even
offline. The imported results stay separate from the live prompt and
history. Treat every label and exit code as an unverified claim. The file
cannot restore a process, replay keystrokes or reconnect to a host. Only
the selected excerpts leave the tab when you download them.

The local `shittyui.guest-results` format uses version 1. It accepts one
to eight results up to 256 KiB total. It is separate from the semantic
feed protocol and contains no terminal grid, command field, working
directory, guest filesystem or host credentials.

### Shell and screen boundaries

`createCommandShell` from `@potty/session/guest` starts in `/work`. Directory,
variables and previous exit status survive between submissions. The
[command view](../src/shittyui/potty/liveJob.ts) uses the SDK's command ID
to associate input and results with one submission. Shell reports are
forgeable display metadata. The native zsh integration remains independent.

The reader keeps up to 32 commands in memory. Capture starts off. Turning it
on requests up to 65,536 UTF-16 units of PTY text per command. The reader
shows up to 400 lines and marks truncated results. Text can include stderr,
echoed input and background writes. Avoid secrets. Control sequences can
prevent plain text capture. Evidence of another writer can disable capture
for the rest of the guest. The current terminal may still show earlier
commands, so its grid never becomes a result or searchable text.

Tap the grid to focus input. Mouse reporting uses the negotiated VT encoding.
Hold Shift for local selection. **80 cols** keeps tables wide on narrow
devices. Pan horizontally or turn it off to request a narrower PTY. Some
tools hide columns at smaller sizes.

The live grid uses the SDK's `createGraphicsRenderer` with transparent
canvases above and below selectable text. Explicit cell backgrounds and
z-order come from the same decoded snapshot. This requires a matching
Potty SDK with graphics support. The guest accepts inline Kitty images,
frame edits and Unicode placeholders. File and shared-memory transports
stay disabled. The reader sends the actual device-pixel pitch and pointer
position, even at mobile display scales. Each backing store has a ceiling
of four megapixels. At larger sizes the image planes scale to fit while
input remains in device pixels. Font fidelity depends on the browser.

Switch to **Terminal** during an interactive image update to see the same
PTY in PottyPanel. Switching back restores the latest frame. The image
buffers belong to the live view and never enter command history, text
capture, search or export.

**Ctrl+C** requests an interrupt. **End shell**, outer-shell exit, a lost
worker or the SDK's five-minute command timeout ends the guest and discards
its files. Use `(exit 7)` to return a status without closing the outer shell.
An unconfirmed command has an unknown outcome and is never retried. You can
still inspect history until **Start fresh guest** reloads the tab.

`mise run build:shittyui` produces the private React embedding module at
`target/shittyui/index.mjs`. Its host supplies React and installs the
exported `readerStyles` inside the reader's shadow root. It also exports
`liveSurface` and `TerminalGrid` for hosts with decoded terminal frames.
See the [presentation rule](shitty-ui-protocol.md#choose-the-live-view).
The optional
Potty build consumes that module and writes to `target/potty`, separate
from the application bundle in `dist`.

## Inspect a host project

The project build uses only the packaged React panel and session SDK in the
browser. It requires the [Potty transcript SDK](https://github.com/frangonf/potty/blob/main/docs/specs/job-transcripts.md)
and its matching project manager, both on Potty's `main`. Build the SDK with
`pnpm build:sdk` inside Potty's development shell. Set `POTTY_ROOT` to that checkout if it differs
from `../potty`. Alternatively set `POTTY_MODULES` to a `node_modules`
directory containing the matching `@potty/session` and `@potty/react` packages.
The project smoke test also needs `POTTY_ROOT` for the local foreground manager.
The app and disposable LAN guest build independently.

1. In a disposable project start `potty serve --clean`. This still runs
   with the permissions of your account.
2. In the same project run `potty web --clean --allow-tasks --app-origin http://127.0.0.1:5191`.
   Keep the private gateway link off the command line and out of shared
   logs. It grants shell access and access to retained job output.
3. In a third terminal in that project run
   `potty run --clean --capture --name check -- /bin/sh -c 'seq 1 2000; echo failed; exit 7'`.
4. Run `mise run dev:project` in shitty. Open [the loopback reader](http://127.0.0.1:5191/)
   and paste the link in the masked field. Select **Failed only**, open
   **check** and filter for `failed`. Only the selected job requests text.
   Each page renders up to 100 lines. Filtering searches all retained lines.
5. For automation set `CHROME` to the Chromium executable and run
   `mise run test:project`. The test uses a new disposable foreground
   manager with a clean environment and a temporary loopback gateway.

The reader never treats a job name as executable input. Potty merges PTY
streams and retains up to 65,536 UTF-16 units for each opted-in plain text
result in its last 32 jobs. Any terminal controls beyond tabs and ordinary
line endings, including color escapes, suppress the copy. A live session
opens as an observer. The host owns session lifetime and the original grid.
Reload the reader and supply the link again to reconnect. The app does not
store it in the URL or browser storage. Stop the gateway to revoke the link.

### Move between clients

Use the link button beside an output line. The copied reader URL contains
only its origin, a job UUID and the one-based line number in the retained
text. It excludes the gateway credential, label, query and output. A link
reveals a job identifier. Share it only with trusted collaborators.

Open it in a second browser with the same reader origin and connect
separately to the original project. The reader opens the right page and
highlights the linked line, even when the first client filtered its view.
Missing or evicted jobs stay unavailable. The link never attaches to a
terminal, executes input or selects a similarly named replacement job.

To resume a running shell choose it under **Live sessions**. The first
view is read-only. When the current controller detaches, **Take control**
requests a new attachment from Potty. **Release control** switches back to
watching. Returning after an error also starts with an observer. The smoke
test checks both paths in separate Chromium contexts on the same machine.

## Pair an existing xterm.js host with ShittyUI

Run `mise run dev:web` and open [the xterm.js example](http://127.0.0.1:1420/xterm.html).
The example uses a real xterm.js terminal with three simulated jobs. Select
a job, then clear scrollback. The terminal loses the marker while the result
remains readable. The fixture is for development only. Neither xterm.js nor
a live shell ships in the private library.

The [add-on](../src/shittyui/xterm/TaskMarkers.ts) uses xterm.js
[markers and line navigation](https://xtermjs.org/docs/api/terminal/classes/terminal/).
Load one instance per terminal attachment. The host chooses the session
and epoch. Wait for preceding terminal writes to complete before starting
a task so the cursor is on the intended line.

```ts
import { TaskMarkers } from "@shittyui/xterm";

const markers = new TaskMarkers({ session, epoch });
terminal.loadAddon(markers);
const running = markers.start(command, directory);
const id = running.items.at(-1)!.id;
render(running);
const completed = markers.finish(id, result);
render(completed);
```

The host supplies a serial task lifecycle and captured text. Call
`markers.reveal(id)` from a user action to jump to the original row.
An alternate buffer, a trimmed marker or a disposed attachment returns
false. Keep the saved result visible in those cases. The add-on never reads
screen contents, parses VT bytes, takes input or runs a command. Dispose it
with the terminal. The test exercises a second emulator within this repo.
An independent developer still needs to try the integration.

## Further external experiments

1. **Potty owns execution.** Its project manager already runs local PTYs,
   supports watchers and one controller, and tracks job exits. The
   project reader uses explicit job output when available. Extend this to
   integrated shells only with trustworthy command lifecycle events.
2. **ShittyUI owns inspection.** Feed the same fixture from Rust and Potty
   into a framework-free reader and the React conversation. Assert matching
   identities, output, exit, truncation and recovery after a missing update.
   Preserve the same reading anchor while new output arrives. Test a host
   that can observe but cannot write, resize or execute.
3. **shitty owns mobile access.** The [native job reader](roadmap.md#potty-results-over-ssh)
   can inspect retained results on a verified SSH connection. Live Potty
   control currently uses the separate browser project reader. Verify a
   physical handoff before expanding the native bridge.
4. **Invite a third host.** Give an editor or agent-tool developer the fixtures
   and integration notes. Measure time to first useful result and compare
   finding a failure and returning to live work against that host's grid.

Proceed to an SDK if the third host can integrate without app internals and
people complete the workflow faster with no loss of terminal correctness.
If the value depends on guessing each TUI's layout, stop that generalization.
Keep the useful reader and invest in explicit producer integrations. Check
distribution terms separately before sharing code between projects.
