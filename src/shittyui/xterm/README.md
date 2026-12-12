# @shittyui/xterm

A private xterm.js add-on. Provide xterm and the matching ShittyUI core.
Create one `TaskMarkers` per attachment. Register the add-on with
`terminal.loadAddon(markers)`. Report a task through `markers.start`
and `markers.finish` using real host events. Call `reveal(id)` to
scroll to a live marker. This returns false after marker loss or in the
alternate screen. Retained results stay readable. Dispose on detach.
