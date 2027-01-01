# Local result views

A result view maps completed CLI output to a table or labeled bar chart. You
can write a definition for any program that produces a JSON array, JSON Lines
or tab-separated text. A host can also use its own adapter to supply these
rows. Everything runs locally. No account, agent, model, cloud service or
executable extension is required.

## Try it without connecting

1. Open **Preview ShittyUI** in a preview build. Expand **Reader experiments**
   and turn on **Custom result views**.
2. Select **Use template**, then **Add view**. Close the experiments panel.
3. On the sample `du -sk src docs tests` result, open **Result actions**.
   Choose **Sizes · bars**, then **Paths · table**. The first chart has three
   bars, with the largest at 320 KiB. Choose **Original text** to dismiss it.
4. To use your own definition with a live session, open **Settings** →
   **Reader experiments**. Paste the definition, add it and select it from a
   completed result. Remove a view from the same settings.

Views start off. Definitions stay in memory for this WebView and are shared
between its readers. Keep your own copy of any definition you want to reload.
No command is launched by enabling a view. No output is saved. The normal
SSH build, running commands and rigid screens keep their existing rendering.

## Write a definition

This example uses one object per line, such as
`{"file":"tests","elapsed":7.5}`. It maps two literal fields to bar labels
and magnitudes. Change `view` to `table` to display cells only.

```json
{
  "version": 1,
  "id": "timings",
  "name": "Elapsed time",
  "input": "jsonl",
  "view": "bars",
  "columns": [
    { "key": "file", "label": "File" },
    { "key": "elapsed", "label": "Seconds" }
  ]
}
```

- Use a unique id starting with a lowercase ASCII letter, then lowercase
  letters, digits or hyphens, up to 32 characters. Labels, names and JSON
  field names accept up to 48 UTF-16 units and exclude control and bidi
  control characters.
- For `json`, supply an array of objects. For `jsonl`, supply one object per
  line. Keys are literal own fields. Dots do not traverse nested objects.
  The keys `constructor`, `prototype` and `__proto__` are reserved.
- For `tsv`, use numeric keys from 0 to 63. A single column with key 0 also
  works for one item per line. All rows are data, including the first.
- A table selects 1–8 distinct columns. Bars use two columns, label then
  nonnegative value. Widths scale to the maximum. All-zero rows produce
  empty tracks. Values stay visible as text. The view always uses the
  complete output in original order, independent of wrapping and filtering.
- A viewer supports eight definitions, each up to 4,096 UTF-16 units.
  A projection accepts up to 65,536 units and 2,000 source lines, 1–100 rows,
  512 units per cell and 16,384 displayed units in total. Selected values
  must be strings, booleans or finite numbers within the safe integer
  magnitude. Keep identifiers as strings for exact representation.
- Incomplete output, unsupported fields, malformed rows and over-limit data
  leave the original text available. There are no command patterns, HTML,
  URL actions, scripts, regexes, permissions or network hooks.

## Embed a CLI integration

The host owns launch, process outcomes and authorization. For an arbitrary
CLI, use the [task adapter](shitty-ui-protocol.md#adapt-an-explicit-task)
with trusted lifecycle signals. Keep a fresh adapter per attachment. Pass
only definitions selected by the user or configured in the host.

```tsx
import { parseResultPlugin, TaskFeed } from "@shittyui/core";
import { ShittyUi } from "@shittyui/react";

const plugins = [parseResultPlugin(userDefinition)];
const tasks = new TaskFeed({ session: "build", epoch: "one" });
const started = tasks.start(displayName);
const completed = tasks.finish(started.items.at(-1)!.id, capturedResult);

<ShittyUi snapshot={completed} resultPlugins={plugins} />;
```

A headless host can instead call `projectResult(plugin, output, truncated)`
after the user's selection. A separate React viewer can put `ResultViews`
next to its own plain text. Mount a fresh viewer when job identity changes.

Pi remains the reference for attributed tool results. Its RPC channel
supplies call IDs, outcomes, text, diffs and extension requests. A host may
pass the same `resultPlugins` to `ToolReport` for explicitly attributed text.
Diffs and permission requests stay separate. A view cannot create tool
events, pair calls, authorize actions, send input or alter feed playback.
