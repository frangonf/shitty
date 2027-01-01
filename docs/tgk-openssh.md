# Real applications over SSH

Run `mise run test:tgk` on Linux as a regular user with OpenSSH server,
`ssh-keygen`, Vim and [TGK](https://github.com/terminal-graphics/tgk)
installed. Set `TG` to the absolute path of the trusted `tg` executable
if it is outside PATH. Keep its rendering runtime beside it. Use a standard
build with the conversation preview off.

The test builds Shitty's Rust integration test in the desktop environment.
It runs that binary with a temporary unprivileged OpenSSH daemon on
127.0.0.1. The daemon accepts a disposable key for the current user, disables
forwarding and restricts sessions to one fixed local script. It leaves the
user's SSH configuration and known hosts alone. OpenSSH needs a usable
login shell and a private home directory. The script runs with a temporary
home and no Vim configuration. The fixtures use local files only.

## Coverage

- Open a real editor on the alternate screen, resize the terminal, edit a
  line and check the saved text.
- Enable graphics on that attachment. Request inline transfers and verify
  the decoded pixels of an SVG and a bar chart.
- Load an interactive local HTML page. Send a key over SSH and check that
  the page changes from red to blue.
- Observe eight successive frames of the animated demo, quit and check the return
  to a text prompt.

The test fails on a stage timeout, an unexpected host key or a missing
pixel transition. It uses the same session manager, terminal actor and
generation-checked image lookup as the app. It reports per-stage elapsed
times for diagnosis. The animation rate is capped at the sender. These
times include process startup and network scheduling and cannot measure
screen refresh rate or Android GPU performance. Use the separate Canvas
smoke test to verify composition and the hardware checklist for touch,
rotation, memory pressure and display latency.

This covers the direct Kitty transport used over SSH. File, shared-memory
and temporary-file transfers must stay disabled for remote clients.
The demo checks successive application frames. It does not certify every
Kitty protocol extension.
