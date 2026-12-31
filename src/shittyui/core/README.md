# @shittyui/core

A private ESM reader for command history and job evidence. It requires no DOM,
React, SSH client or running shell. Use the same session and epoch throughout
one feed. Replace local reading state on a new attachment.

```js
import { decodeShittyUiSnapshot, historyMatches } from "@shittyui/core";
import commands from "@shittyui/core/fixtures/commands.json" with { type: "json" };

const history = decodeShittyUiSnapshot(commands);
const failures = historyMatches(history.items, "UTC", "failed", new Set());
```

The archive includes the protocol schemas, test vectors and an example
recording under `@shittyui/core/protocol/`. Use `parseRecording` to validate
a recording before replay. A stale base requires a fresh snapshot. A
decoded grid alone provides no evidence of command boundaries or exit status.

For live delivery, negotiate features against host policy with `negotiateFeed`
and pass the local agreement to `new FeedReader(identity, agreement)`. Recheck
`reader.canOffer(action)` together with host permissions at dispatch. The
agreement schema and the stream vectors cover recovery, end and read-only
behavior independently of the React viewer.

`parseResultPlugin(json)` validates a local, declarative view definition.
`projectResult(plugin, output, truncated)` maps logical output from a completed
task to table cells or labeled bar values. It rejects incomplete input and
never runs a task. Keep the original result visible on error.

The host owns storage, transport and authority. Treat command output as sensitive.
The feed protocol is experimental. See the included AGPL license.
