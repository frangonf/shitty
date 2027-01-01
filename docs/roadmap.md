# Product roadmap

**Updated:** 2026-12-31

Shitty should be the terminal you use every day on Android and desktop.
Ordinary SSH opens the account's login shell in the classic Ghostty grid.
Experimental views and execution environments stay opt-in. A usable terminal
must never depend on an assistant, a cloud account or a vendor integration.

## Development sequence

Track implementation, automated evidence and [device acceptance](#combined-acceptance-still-pending)
separately. A passing desktop or browser test leaves hardware verification open.
Review dependent changes against their immediate parents.

| Phase | Priority | Deliverable                                       | How to evaluate it                                                                                                                                                                                                                                        |
| ----- | -------- | ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | P0       | A reliable classic terminal                       | Exercise fast drags, secondary touches, selection, clipboard, key order, zoom and [local and reverse forwarding](ssh-forwarding.md). Benchmark real rendering and memory costs.                                                                           |
| 2     | P0 / P1  | Device acceptance and modern terminal graphics    | Record Gboard, rotation, backgrounding and reconnect results for SSH, Mosh, NetBird and zmx. Check Kitty images and [TGK](https://github.com/terminal-graphics/tgk) charts, web previews and animations over SSH. Measure desktop and Android separately. |
| 3     | P1       | A shared session interface and local desktop PTYs | Use a real local shell on Linux and macOS. Run a full-screen editor, resize it, switch sessions, exit and check child cleanup. Use Shitty for everyday development.                                                                                       |
| 4     | P1       | A native Termux bridge                            | Start a local session on Android without SSH. Termux owns its packages. Test permission denial, process exit and switching between local and remote sessions.                                                                                             |
| 5     | P2       | ShittyUI and portable results                     | Prove history, reflow, search, pins, actions and transitions on devices. Check inline graphics and versioned feed compatibility in independent hosts.                                                                                                     |
| 6     | P2 / P3  | Alternative environments and extensions           | Exercise Potty and Unkernel offline, including Android feasibility, portable sessions and retained results. Try declarative CLI integrations, custom result views, alternate controls and BOOX rendering. Keep Pi as a reference integration.             |

### Implemented in the classic terminal

- Pointer releases flush pending motion. A second touch cannot take over an
  active mouse drag or scroll. Pinch before scrolling, or use the font controls
  in Settings. See [touch and keyboard behavior](learnings/android-ime.md).
- Select and copy the visible grid, including wrapped lines. Add, reorder
  and reset extra keys. Neither feature records a terminal transcript.
- Forward TCP through the current SSH session in either direction. A new
  session starts with no forwards. The server must permit the requested operation.

### Target architecture

The classic canvas and the experimental conversation view share a session
core. It owns the terminal lifecycle, dimensions, ordered input, cancellation
and a session's supported operations. A local PTY, Termux, SSH, Mosh or a
guest supplies the execution environment. SSH-only actions require an
authenticated SSH connection. A guest can supply a semantic feed directly
when it has no VT grid. No renderer interprets terminal escape sequences.

### ShittyUI preview

The conversation, its view controls and zsh startup are an opt-in experiment.
Use [the independent reader](shittyui-extraction.md) to try the portable surface.
The [December review plan](review.md) records the earlier mobile baseline.

The separate presentation hypothesis is **ShittyUI**: a mobile VT-to-UI translation layer.
Reliable touch and Gboard input combine with reflowable linear output and live
HTML terminal regions that keep coordinates for cursor-addressed state even when
the cursor is hidden, so primary-screen shell work and interactive
applications remain readable, addressable and usable on a phone. Rust and
Ghostty interpret terminal state; React renders decoded contracts. See
[shitty-ui.md](shitty-ui.md).

The [ShittyUI platform review](shitty-ui-platform.md) explores a second
host, program status signals and the requirements for a portable result
contract. The standalone preview uses sample data. The optional
[Potty project reader](shitty-ui-platform.md#inspect-a-host-project)
uses real sessions, opt-in job output, line references and explicit control
handoff. Native SSH can inspect retained jobs. Public SDK distribution remains open.

## Mobile workspace baseline

The differentiating MVP consists of the implemented foundation and its
remaining proving slice:

1. **Mobile terminal interactions**
   - tap-to-focus Gboard with drag/tap separation;
   - Ghostty-owned touch and wheel scrollback;
   - rigid alternate-screen applications.
2. **Opt-in zsh integration**
   - a preview build that launches integrated zsh from the first prompt
     when available, regardless of the configured login shell, with untouched
     login-shell fallback;
   - byte-transparent OSC 133 observation scoped to the session integration
     token, plus Ghostty-owned OSC 7 handling;
   - tolerant command lifecycle recovery for incomplete or repeated
     session-tagged markers;
   - the existing Bash integration retained but inactive until shell selection
     or automatic configuration becomes an explicit product feature.
3. **ShittyUI conversation workspace in preview builds**
   - bounded editing, running, completed and shell-output state extracted in
     Rust through Ghostty grid references and semantic selection;
   - one full-height, reflowable React conversation with a shell-owned composer
     and streamed output;
   - explicit Tab-completion choices, native zsh autosuggestions, multiline
     input and exact-buffer Send behavior;
   - rigid Canvas presentation retained only for Terminal mode,
     alternate-screen applications and compatibility fallback.
4. **Mobile presentation controls**
   - in preview builds, explicit ShittyUI/Terminal selection with a header-only swipe shortcut
     and scrollable key-row settings;
   - a connected top bar that defaults visible in portrait and hidden in
     landscape, with separate persisted orientation preferences;
   - automatic rigid terminal presentation for alternate-screen applications;
   - Android edge-to-edge layout with a native [status bar and keyboard policy](learnings/android-ime.md);
   - Terminal by default. Only preview builds expose **Default view**.
5. **Live primary-screen VT blocks in the optional preview**
   - render a running primary-screen application as a live HTML surface inside
     its stable ShittyUI block, keeping coordinates for cursor-addressed state
     and reflowing a cursor-hidden frame one line per terminal row;
   - reflow ordinary linear output while preserving rows and columns for the
     mutable region until PTY resize lets the application repaint;
   - launch regular-mode Pi from the ShittyUI composer, complete a real coding
     turn with Gboard and exit back to the exact feed position;
   - retain fullscreen Pi and all alternate-screen applications as rigid Canvas
     fallback.

Automated coverage for the full-height
[ShittyUI conversation workspace](shitty-ui-conversation.md), deterministic Pi
VT replay and grouped HTML live surface is complete. The remaining MVP work is
combined Motorola/Gboard acceptance: shell composition, stable follow/inspect
scrolling, selection/copy, live Pi input and redraw, resize, exit restoration
and alternate-screen fallback. The proving journey is
[regular-mode Pi inside ShittyUI](pi-mvp-acceptance.md). Decode, derive and DOM
commit measurements remain the basis for renderer optimization rather than
speculation.

## Approved narrow exception: saved servers and keys

Android supports private-key import and [Saved servers](ssh-keys.md), with one
device-authenticated vault unlock and optional saved passwords or key
passphrases. Legacy saved keys migrate into the vault when used in a saved profile.

The stack implements Ed25519, ECDSA P-384 and experimental ML-DSA composite keys, public-key management
and confirmed remote installation. See the [key management plan](server-key-management.md)
for remaining hardware and server checks.

## Live SSH sessions

Open and switch between independent connections from **Sessions** while the app
runs. Android can minimize the app and show an active-session notification.
Connections end when the app process exits.

## Original MVP scope

The new delivery sequence brings persistence and structured agent work forward.
The original MVP checklist continues to describe the generic terminal path.
Keep optional features explicit. Never infer agent events from terminal text.
Additional shells remain outside the stack.

## SSH terminal images

On supported WebViews, **Settings → SSH terminal images** controls direct
Kitty graphics across live, new and saved SSH sessions. E-ink appearance
turns images off while preserving the choice. Mosh keeps them off. Disabling
images releases their storage. An application must retransmit its images to
show them after re-enabling.

The rigid Canvas grid follows Ghostty through primary scrollback and the
alternate screen. Visible images temporarily take precedence over ShittyUI.
The [architecture decision](ADR-0001-architecture.md) describes the budgets
and binary snapshot contract. File, temporary-file and shared-memory transfers
are disabled.

With passthrough enabled, tmux can redraw between the image chunks it
forwards. Shitty accepts up to 256 bytes of redraw controls per gap,
including the ASCII character set, scroll margins and the cursor and mouse
modes used by tmux. Ordinary text, resets, screen switches and unrelated
mode changes cancel the upload. The [graphics tests](../src-tauri/tests/terminal_graphics.rs)
replay both observed redraw patterns with reads as small as one byte.
Shitty leaves tmux configuration unchanged and ignores images nested in
unprocessed passthrough wrappers.

The [loopback test](../src-tauri/tests/ssh_terminal_graphics.rs) runs
the session manager against an embedded SSH server. It checks ordered
replies, frame edits, asset revocation, rejected local media and pixel
resizes. The separate browser replay checks the Canvas layers. These
fixtures leave physical Android and live server acceptance open.

For the offline check, set `CHROME` to a local Chromium executable if the
Playwright browser is unavailable. With the Linux development shell ready,
run the fixed synthetic image stream through Rust and a disposable headless
browser. No SSH account or display server is required.

```bash
set -o pipefail
mise exec -- jdix dev -- cargo run --locked --quiet \
  --manifest-path src-tauri/Cargo.toml --example terminal_images |
  mise exec -- node scripts/smoke-terminal-images.ts
```

The check reads Canvas pixels at two display scales after edits, composition,
scroll-independent redraws, alternate-screen restoration, Unicode placeholder
rows and deletion. It also checks asset reuse. Physical Android and E-ink
verification remain open.

## Scroll ownership

Scrolling has different owners depending on terminal mode:

- A classic or unsupported primary-screen session scrolls Ghostty's bounded
  viewport. React receives only the visible grid snapshot.
- A shell-integrated primary-screen session uses the full-height React
  ShittyUI feed for editing, running and completed commands. Rust supplies both
  lifecycle state and decoded terminal state. Linear output reflows; the
  active cursor-addressed region remains a coordinate-preserving HTML surface,
  including cursor-hidden frames.
  React never parses bytes or reconstructs history from old frames.
- An alternate-screen application uses a rigid HTML grid in ShittyUI or
  the canvas in Terminal mode. Its gestures are either local terminal controls or remote mouse input;
  its cells never become ShittyUI history.

Ghostty scrollback therefore remains ShittyUI's compatibility path; it is not
temporary React-side history.

## Interactive terminal controls

The native SSH terminal answers DA1, XTVERSION, DECRQM, CPR and DECXCPR
startup probes. Ghostty handles synchronized output (DEC 2026). The PTY,
size queries, in-band resize reports (DEC 2048) and mouse reports share the
canvas backing grid. Each measured cell rounds to whole device pixels,
including on displays with fractional scaling. The HTML grid keeps its CSS
dimensions. Applications can request hover and drag tracking (DEC 1003) and
pixel coordinates (DEC 1016).

Hardware keys carry press, repeat, release and modifier state through the
active screen's Kitty keyboard mode. A key-row tap sends both edges together
when the application requests releases. IME composition and AltGraph still
commit text through the textarea. The ShittyUI shell composer keeps its
private multiline binding.

OSC 4 queries Ghostty's indexed palette. OSC 10 and 11 query foreground and
background colors, including application overrides. Light and E-ink apply
additional contrast adjustments when painting. Both count as light for
`CSI ? 996 n` and DEC 2031 scheme changes. `CSI ? 998 n` and DEC 2033
report whether the session's terminal view is open in a visible document.
Window focus is independent. Remote clipboard access stays denied.

Synthetic engine, actor and DOM tests cover these paths. Check display
scaling, pointer capture, a hardware keyboard, Gboard and background
transitions on a physical Android device before recording acceptance.

## Named remote sessions

For long-running terminal work, expand **Session · ordinary SSH** before
connecting and enter a workspace name. The remote login must have `zmx`
on its non-interactive PATH. Attaching creates the named workspace when it
doesn't exist. It uses Terminal mode. **Detach** closes this SSH connection.
Re-enter the same name on the same account to attach again after process
death. **End remote workspace** requires the name and stops other clients too.
A server reboot or a terminated workspace can lose remote state.

If the current saved workspace loses its connection, the app can retry at
2, 4 and 8 seconds, using the profile ID and normal host verification.
Navigation, cancellation, a vault lock, an explicit exit or a credential
failure stops recovery. A quick connection or manually entered credential
requires connecting again. No outgoing keystrokes are replayed. The app
does not store a terminal transcript or an automatic startup connection.

## Embedded NetBird on Android (experimental)

[Join a NetBird network](netbird.md) from the connection screen and select
**Use NetBird** per host. Pick a peer by name or enter its overlay IPv4
for SSH and Mosh. Android can remember one enrolled identity with device
authentication and restore it on demand. The SDK uses its Android relay path.

Physical acceptance remains open. Test a real setup key on a phone,
switch between Wi-Fi and cellular during Mosh, and check reconnection
after backgrounding. Verify an enrolled device can reconnect after process
death and a revoked device cannot. Direct peer connections and SSO remain
future work.

## Mosh roaming (experimental)

Expand **Session · ordinary SSH**, enable **Mosh roaming** and connect
with either a quick login or a saved server. SSH remains the default.
The remote login needs [mosh-server](https://mosh.org/) on its non-interactive
PATH, a UTF-8 locale and UDP ports 60000–61000 reachable on the same host.

The app verifies the SSH host and authenticates as usual. Rust runs
`mosh-server new`, reads the one-time key and port from that channel, closes
SSH and starts encrypted UDP to the same IP address using
[mosh-rs](https://docs.rs/mosh-rs/). The key stays in the native process.
The app waits for an authenticated screen update before showing a live
session. If startup fails, check the server and firewall or choose SSH.

Mosh keeps the live shell across short outages and client network changes.
After five seconds without replies or acknowledgements, the app pauses new
typing and shows a waiting message. Input already submitted can still arrive
on recovery. Send at most 16 KiB per paste. The client ends the connection
if outstanding input exceeds 64 KiB. **Disconnect** requests server shutdown.
After process death, use a named zmx session for work that needs reattachment.

Mosh synchronizes the visible screen. It uses Terminal with local prediction
disabled. Color and input modes depend on the protocol's intermediate VT
screen. Use SSH for ShittyUI, zmx attachment, Pi or installing public keys.

Run the optional stock server tests on a machine with `mosh-server` installed
and a UTF-8 locale. They use loopback and a disposable shell.

```sh
mise exec -- cargo test --manifest-path src-tauri/Cargo.toml --locked --lib stock_mosh -- --ignored
```

## Potty results over SSH

With a connected SSH session open **Settings → Potty project jobs**.
Enter an absolute project directory on that host and select **List jobs**.
Use ASCII letters, numbers, spaces, dots, slashes, underscores and hyphens.
The remote login needs the [Potty result CLI](https://github.com/frangonf/potty/blob/main/docs/cli-contract.md)
on its non-interactive PATH. The list includes up to eight running jobs
and the latest 32 completions. A project with no manager returns an empty list.

Choose a captured job to fetch its output, filter it and copy retained lines.
Refresh the list after a running task finishes. A failed refresh clears
the previous list. Results use separate read-only SSH exec
channels with a 20-second deadline and a 512 KiB response limit. The bridge
does not forward a gateway, start a manager, request terminal control or
send input to the live shell. Mosh has no SSH channel after bootstrap.
For browser control and exact-line links see the
[project reader](shitty-ui-platform.md#inspect-a-host-project).

## Pi over SSH

Open **Settings → Pi coding agent**, optionally choose a remote project
directory, then select **Start remote Pi**. This starts a temporary RPC process
on a separate channel in the current SSH connection. Configure Pi on the
server first. Only use trusted projects and extensions. The process has the
remote account's permissions. Pi can run tools without prompting. The client
displays questions when an extension explicitly requests interaction.

**Stop** aborts the current turn. **Terminal** leaves Pi running while you
use the terminal or **Sessions**. Tap the Pi status to return. **End agent**
closes the channel. The structured conversation is local to that live SSH
connection, including when the terminal is attached to zmx. It keeps up to
80 recent entries in memory, displays text, bold spans, code fences, tool
results and diffs, and limits each RPC record to 4 MiB. Verify an actual
coding turn, extension questions, backgrounding and reconnect on the target
device before release. Regular Pi in a PTY remains a separate acceptance path.

### Inspect a tool result

The [Pi tool event contract](https://github.com/earendil-works/pi/blob/main/packages/agent/src/types.ts)
supplies a tool call ID. The reader pairs a completion only with a unique
matching start in this agent session. Missing, evicted or ambiguous calls
leave separate entries. Open a result to inspect output and any reported
diff. Filter or copy each independently. Text and diff previews are capped
at 16,384 Unicode scalar values each. Omitted content is marked. A reported
tool failure remains separate from shell exit status and Potty job identity.
The reader cannot authorize an agent action.

## Working with results

Use **History** in ShittyUI to search commands and output, filter failures
and pin retained commands. Pins and reading positions belong to the live
session and expire with its bounded history. **Edit** reuses a single-line
command at the shell prompt. The duration beside the exit status measures
time between shell markers reaching the client, so buffering can affect it.

Use **More** on a completed result to copy a logical line, link or path.
Detected values are copy-only. Android can share a result up to 128 KiB.
Review the command and output before sharing. **Settings → Extra keys**
adds selectable shortcuts to the terminal key row.

While the Android activity is in the background, the existing service
notification can show the latest completed command lasting at least ten
seconds, a settled Pi turn or a pending extension question. It contains no
command text, host, user, output or question details. Returning to the app
restores the session count.

## Combined acceptance still pending

- Check touch input, Gboard, rotation, alternate-screen return, search anchors,
  copy and the share chooser on hardware.
- Test vault lock and migration, key generation and confirmed installation
  against a disposable SSH account. Keep password recovery available.
- Interrupt connectivity, cancel a retry, detach and manually reattach after
  process death. Verify that only the explicitly named workspace ends.
- Try both Pi modes, including a real model turn, a question, a diff, Stop,
  session switching and background status. Check notification denial too.
- Switch a live Mosh session between Wi-Fi and mobile data, verify recovery
  and input after rotation, then disconnect. Also try a UDP-blocked network.
