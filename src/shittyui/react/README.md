# @shittyui/react

Private React components for reading command history, one retained job
or an attributed tool result. Install the matching `@shittyui/core` package
and provide React in the host.

```tsx
import { ShittyUi } from "@shittyui/react";
import { decodeShittyUiSnapshot } from "@shittyui/core";
import { readerStyles } from "@shittyui/react/styles";

const snapshot = decodeShittyUiSnapshot(recording);

export function Reader() {
  return (
    <>
      <style>{readerStyles}</style>
      <ShittyUi theme="dark" snapshot={snapshot} />
    </>
  );
}
```

Mount the component **inside a shadow root** on a sized host. The exported
stylesheet includes a reset for the reader. Keep it inside that shadow root.
Each instance owns local search, pin and collapse state. Remount with a fresh
key on attachment or epoch change. The host can provide `renderRunning` for
a decoded grid. Keep clipboard access, input, sharing and permission checks
in explicit callbacks. Supply no actions for an observer.

`JobReader` and `ToolReport` accept host-provided evidence. The library
has no SSH, Tauri, xterm or Potty dependency. See the included AGPL license.

Pass `resultPlugins` to `ShittyUi` or `ToolReport` for optional, user-selected
tables and bar charts. Use stable, unique definitions from
`parseResultPlugin` in `@shittyui/core`. A standalone `ResultViews` accepts
`plugins`, `output` and `truncated` beside your own plain text viewer.

Set `pagedResults` to offer a high-contrast, paged presentation of completed
output. When another surface takes the display, set `presented={false}` to
preserve the reader and release Back, scrolling and selection handling.
