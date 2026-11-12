# Probing TUI VT behavior with zmx

This playbook records how Pi was evaluated without attaching the investigating
agent directly to the TUI. zmx was a local development harness: it supplied a
controllable PTY, raw and normalized history, byte-level input and durable probe
sessions. Reuse the technique when validating another TUI, multiplexer or
terminal protocol against shitty.

zmx is not a dependency of the Pi HTML-rendering MVP. Productized persistent
sessions, detach/reattach and reconnect UX belong to the later transport phase
alongside mosh and related SSH work. Saved server profiles now have a separate
[saved-server/key-management plan](../server-key-management.md); they do not
restore terminal sessions. This document is retained because the probe method
and evidence remain useful for that future work.

The goal is to answer four separate questions:

1. Which VT modes does the application request?
2. Does the application use primary or alternate screen?
3. Can shitty's Ghostty core encode the input the application expects?
4. Does a persistence layer replay and restore those modes correctly?

Rendered screenshots or normalized scrollback cannot answer all four. Preserve
and inspect the raw escape stream as evidence.

## Safety and hygiene

- Use a unique, dedicated zmx session name.
- Capture logs under `/tmp`; raw terminal logs can contain prompts, paths and
  application output.
- Do not type secrets into the probe session.
- Disable application telemetry, update checks and unsupported capabilities
  where practical.
- Avoid an actual API/model request until startup and input behavior are known.
- Use `zmx run`, `zmx send` and `zmx history` from automation. Do not directly
  attach a noninteractive coding agent to a TUI.
- Label a session that will remain available for physical testing; kill probes
  that are no longer needed.
- Check `git status` after temporary compatibility tests and remove probe files.

## 1. Establish the baseline

Record versions, help output and relevant terminal documentation first:

```bash
pi --version
pi --help
zmx version
zmx help
```

For Pi, regular and fullscreen modes have materially different terminal
behavior, so both were tested:

```bash
pi
pi --tui-mode fullscreen
```

For another TUI, identify flags controlling alternate screen, mouse capture,
inline images, colors, clipboard or terminal integration.

## 2. Launch the application in a detached PTY

For a simple command, pass arguments directly. The session name must precede
`-d`:

```bash
zmx run tui-probe -d env APP_TELEMETRY=0 app --fullscreen
```

Use a shell only when the probe needs a compound command such as changing the
working directory:

```bash
zmx run tui-probe -d bash -lc \
  'cd /path/to/project && exec env APP_TELEMETRY=0 app --fullscreen'
```

Pi also exposes `PI_TUI_WRITE_LOG`, which captures the bytes its renderer writes
before zmx replay is involved:

```bash
rm -f /tmp/pi-tui.ansi
zmx run pi-probe -d bash -lc \
  'cd /path/to/project && exec env \
   PI_OFFLINE=1 PI_SKIP_VERSION_CHECK=1 \
   PI_IMAGE_PROTOCOL=none \
   PI_TUI_WRITE_LOG=/tmp/pi-tui.ansi \
   pi --no-session --tui-mode fullscreen'
```

An application-native write log is preferable when available because it
separates application output from shell startup and multiplexer replay.

## 3. Compare rendered and raw history

Normalized history is useful for checking what a person sees:

```bash
zmx history pi-probe | tail -80
```

Raw history preserves VT sequences:

```bash
zmx history pi-probe --vt > /tmp/pi-probe.history.vt
```

Always inspect both. A rendered view may look correct while hiding whether the
application entered alternate screen, requested mouse tracking or repeatedly
rewrote primary-screen rows.

## 4. Scan exact byte sequences

Do not rely on terminal rendering or a text grep for control bytes. A short
Python scanner gives repeatable counts:

```bash
python3 - <<'PY'
from pathlib import Path

data = Path("/tmp/pi-tui.ansi").read_bytes()
sequences = {
    "alternate screen on": b"\x1b[?1049h",
    "alternate screen off": b"\x1b[?1049l",
    "basic mouse on": b"\x1b[?1000h",
    "button mouse on": b"\x1b[?1002h",
    "any-event mouse on": b"\x1b[?1003h",
    "SGR mouse on": b"\x1b[?1006h",
    "focus events on": b"\x1b[?1004h",
    "bracketed paste on": b"\x1b[?2004h",
    "synchronized update begin": b"\x1b[?2026h",
    "erase display": b"\x1b[2J",
    "OSC 133": b"\x1b]133;",
    "OSC 7": b"\x1b]7;",
    "hard reset": b"\x1bc",
}

print("bytes", len(data))
for name, sequence in sequences.items():
    print(name, data.count(sequence))
PY
```

Counts establish presence, not complete correctness. Inspect bounded `repr()`
slices around suspicious sequences when ordering matters:

```bash
python3 - <<'PY'
from pathlib import Path

data = Path("/tmp/pi-tui.ansi").read_bytes()
print(repr(data[:500]))
print(repr(data[-500:]))
PY
```

## 5. Drive input without attaching

`zmx send` writes bytes directly to the session PTY. It does not append Enter:

```bash
printf 'draft text' | zmx send pi-probe
printf '/quit\r' | zmx send pi-probe
```

Control keys can be sent as raw bytes:

```bash
zmx send pi-probe $'\003'       # Ctrl+C
zmx send pi-probe $'\004'       # Ctrl+D
```

Enhanced keys can be tested with their protocol encoding. For example, Pi
accepts Kitty/CSI-u `Shift+Enter` for a multiline editor:

```bash
printf '\033[13;2u' | zmx send pi-probe
```

After each action, inspect normalized history to verify visible behavior and
raw history to verify mode transitions. Use harmless editor text before making
a network request or invoking application tools.

## 6. Compare application modes

Run each materially different mode in its own session and compare scans. The Pi
review found:

- regular mode had no alternate-screen or mouse-mode request and redrew the
  primary screen with erase-line and relative cursor movement;
- fullscreen mode immediately requested alternate screen, mouse tracking,
  focus reporting and enhanced keyboard reporting.

This distinction changed the product conclusion. Pi regular mode is the MVP
case for a generic live primary-screen HTML VT surface inside one running
ShittyUI block. Its cursor movement and erases are decoded terminal state, not a
reason to require Pi-specific semantics. Fullscreen mode crosses the existing,
reliable alternate-screen boundary and remains the rigid Canvas fallback.

## Turn the probe into a safe renderer fixture

Do not commit a raw personal session log. Reproduce the required regular-mode
operations with a synthetic home and deterministic harmless content, then keep
the smallest byte fixture that covers cursor movement, erases, styles, wide
cells, synchronized updates and resize. Replay it through `GhosttyEngine` and
store the corresponding versioned decoded snapshot for Rust/TypeScript tests.

Land that fixture, lifecycle assertions and privacy-safe timing hooks before the
HTML renderer. Build the renderer incrementally against them so real Pi VT is
the specification and performance work has a baseline. Diagnostics may record
counts and durations, never cell text, commands, output, cwd or raw payloads.

## 7. Capture zmx replay separately

The application stream and a later zmx attachment are different protocol
surfaces. zmx must reconstruct screen contents and active terminal modes for a
new client.

A disposable `script` PTY can capture initial replay without attaching the
investigating process directly:

```bash
rm -f /tmp/zmx-attach.typescript
TERM=xterm-256color script -qefc \
  'timeout --signal=INT 2s zmx attach pi-probe' \
  /tmp/zmx-attach.typescript >/dev/null 2>&1 || true
```

Scan that file for alternate-screen, mouse, focus, paste and keyboard-mode
sequences. A forced timeout is useful for an initial replay capture but may
bypass the client's normal cleanup, so it must not be used as evidence for
restore behavior.

During the Pi investigation, zmx attachment replayed:

- a clear and cursor-home;
- alternate-screen entry;
- mouse and focus modes;
- bracketed paste;
- Pi's current rendered screen;
- modified-key and Kitty keyboard modes.

## 8. Test normal detach in a controlled PTY

To inspect detach cleanup, spawn `zmx attach` under a disposable PTY, wait for
replay, write zmx's detach byte (`Ctrl+\`, `0x1c`) and continue recording until
the client exits. The important mechanics are:

```python
import os
import pty
import subprocess
import time

master, slave = pty.openpty()
process = subprocess.Popen(
    ["zmx", "attach", "pi-probe"],
    stdin=slave,
    stdout=slave,
    stderr=slave,
    env={**os.environ, "TERM": "xterm-256color"},
)
os.close(slave)

# Drain replay with select/os.read in real code, then detach normally.
time.sleep(1)
os.write(master, b"\x1c")
process.wait(timeout=5)
```

A production probe should use `select.select()` and bounded reads so neither
replay nor exit can block. Save every byte and verify both the client's exit
code and the persistent session's continued presence with `zmx list`.

Pi's zmx detach ended the client with status zero, left Pi alive and emitted a
terminal hard reset (`RIS`, `ESC c`) rather than individual mode-disable
sequences. That reset must be tested against the terminal core because merely
searching for `CSI ? 1049 l` would incorrectly report a failed restore.

## 9. Probe the terminal core with observed bytes

Raw observation proves what the application asks for. A focused terminal-core
probe proves how shitty interprets it.

For Pi, a temporary Rust integration test:

1. created `GhosttyEngine` at the captured PTY dimensions;
2. fed the observed alternate-screen, mouse, focus and keyboard requests;
3. asserted that the snapshot exposed alternate screen and mouse tracking;
4. encoded plain Enter and `Shift+Enter`;
5. fed zmx's detach `RIS` sequence;
6. asserted that the snapshot returned to primary screen.

The observed result was:

```text
Shift+Enter press = ESC [ 13 ; 2 u
plain Enter       = CR
RIS               = primary-screen snapshot
```

Keep such a probe only if it adds durable regression value. The exploratory Pi
probe was removed after execution because existing Ghostty behavior, rather
than new project behavior, was being measured.

## 10. Run one minimal real journey

Only after startup, editor input and restore behavior are understood, submit a
small real interaction. For Pi the prompt requested one exact response and no
tools. Then:

1. wait for the response in normalized zmx history;
2. attach a fresh client;
3. verify that the completed response is replayed;
4. detach normally;
5. verify the TUI remains alive and has zero clients.

A later acceptance pass should add representative application behavior such as
a selector, tool call or long scroll region, but keep protocol discovery small
and deterministic.

## VT interpretation reference

| Sequence or mode           | Question it answers                               |
| -------------------------- | ------------------------------------------------- |
| `CSI ? 1049 h/l`           | Does the app enter/leave alternate screen?        |
| `CSI ? 47 h/l`, `1047 h/l` | Does it use an older alternate-screen mode?       |
| `CSI ? 1000/1002/1003 h/l` | Which mouse events does it request?               |
| `CSI ? 1006 h/l`           | Does it expect SGR mouse coordinates?             |
| `CSI ? 1004 h/l`           | Does it expect focus events?                      |
| `CSI ? 2004 h/l`           | Does it expect bracketed paste?                   |
| `CSI ? 2026 h/l`           | Does it bracket atomic/synchronized redraws?      |
| `CSI > 4;… m`              | Does it request xterm modified-key reporting?     |
| `CSI … u` / `CSI = … u`    | Does it use the Kitty keyboard protocol?          |
| `CSI H`, `A/B/C/D`, `G`    | Does it position or move the cursor to redraw?    |
| `CSI J`, `K`               | Does it erase the screen or current line?         |
| `OSC 7`                    | Does it publish working-directory evidence?       |
| `OSC 133`                  | Does it publish shell lifecycle boundaries?       |
| `OSC 52`                   | Does it request remote clipboard access?          |
| `ESC _ G … ESC \\`         | Does it probe or render Kitty graphics?           |
| `RIS` (`ESC c`)            | Does a client restore state through a hard reset? |

## Analysis rules

- VT contains enough information to render terminal state faithfully even when
  it does not contain application-specific meaning.
- Reflow newline-driven output, but preserve coordinates for rows the
  application addresses directly; responsiveness comes from PTY resize and
  remote repaint.
- Retain actual terminal scrollback and current state, not overwritten redraw
  frames.
- Alternate screen is a strong Canvas boundary for the MVP; cursor-heavy
  primary-screen redraws belong in the live HTML VT surface.
- Do not infer semantic application messages from terminal rows.
- Distinguish bytes emitted by the application, shell, multiplexer and terminal
  query responses.
- Test reconnect/replay independently from initial launch.
- Test normal cleanup independently from forced timeout cleanup.
- A supported protocol sequence still needs a physical input and viewport test.
- Preserve terminal correctness and explicit fallback instead of adding
  application-name or screen-content heuristics.

## Related documentation

- [Pi regular-mode MVP acceptance](../pi-mvp-acceptance.md)
- [Terminal renderer invariants](../invariants.md)
- [Renderer performance learnings](renderer-perf.md)
- [Android IME learnings](android-ime.md)
