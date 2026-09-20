# VT renderer fixtures

`pi-regular.vt` is a synthetic, deterministic stream modeled on the control
sequences observed while probing Pi regular mode. It contains no captured user
session, credentials, private path, command result or model conversation.

The stream covers the outer OSC 133 command lifecycle, retained primary-screen
scrollback, synchronized updates, cursor-addressed redraw, erase, SGR styles and
a wide character. It intentionally overwrites one intermediate line so tests
can reject fabricated history.

`pi-regular.snapshot-v1.bin` is the corresponding versioned snapshot emitted by
`GhosttyEngine` at 32 columns by 8 rows with 64 lines of scrollback. Rust tests
verify it byte-for-byte and TypeScript tests decode the same file.

Refresh the binary only when an intentional terminal or snapshot-contract
change requires it:

```bash
mise exec -- cargo run --manifest-path src-tauri/Cargo.toml \
  --example refresh_pi_vt_fixture
```

Review both fixture diffs before committing. Never replace the synthetic stream
with a raw development capture.
