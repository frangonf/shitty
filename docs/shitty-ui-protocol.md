# ShittyUI experimental feed

Use this JSON contract to display one shell's primary-screen command history
in a host that already owns the session. A producer can send full snapshots
only. A consumer can implement a read-only viewer without a PTY, a grid,
React or a network connection. The app still pulls its existing Rust semantic
payload directly. The envelope here is an experimental host boundary.

Start with the [recording](../src/shittyui/protocol/recording.json). Each
array element is a separate event. The example begins at an editing prompt,
runs a failing test, inspects a diff, retries and ends. The final feed should
equal [the Rust fixture](../src/shittyui/fixtures/commands.json).

## Negotiate once per attachment

Exchange an [offer](../src/shittyui/protocol/offer.schema.json) before
streaming, for example `{"versions":[1],"features":["updates","copy"]}`.
The reader supports envelope version 1. Stop if versions do not overlap.
Empty features mean read-only snapshots and end events. Ignore unknown
features. Reject duplicate values and unknown envelope or offer fields.
An offer contains up to 16 positive safe integer versions and 32 feature
identifiers. The host chooses the intersection with its local policy.

The [agreement](../src/shittyui/protocol/agreement.schema.json) is a local
decision for this attachment. Version 1 accepts only unique, recognized
features. `reuse` and `completions` require `input`. Use `negotiateFeed` to
intersect an offer with host policy. `decodeFeedAgreement` validates the
shape of an existing local decision. Never use a peer's agreement as
authorization. Both paths return a frozen copy. The reader validates the
decision and both identity components when constructed.

| Feature                | Agreed behavior                                                           |
| ---------------------- | ------------------------------------------------------------------------- |
| `updates`              | Allow retained history deltas. Keep full refresh available.               |
| `copy`                 | Offer a local clipboard action on user request.                           |
| `share`                | Offer a host sharing action after review.                                 |
| `input`                | The host can focus its own shell input.                                   |
| `reuse`, `completions` | Require input. Offer insertion into the active prompt without submitting. |

A peer cannot grant privileges. Enforce authorization at the host, including
when handling an intent. Feed events never request execution, grant control,
carry credentials or replace a terminal screen. Render text literally.
Treat output, titles, directories and links as untrusted. Keep recordings
local unless the user has reviewed them for secrets. Bound bytes before
parsing and apply backpressure in the host.

## Deliver events in order

Every [event](../src/shittyui/protocol/event.schema.json) carries `version`,
`session`, `epoch` and `type`. The identity components, session
and epoch, are opaque host-assigned identifiers. Identifiers use 1–128 ASCII
letters, digits, dots, underscores or hyphens. Bind the reader to both IDs
before delivery. A different producer, replacement shell or reset revision
sequence requires a fresh epoch and fresh state.

1. Begin with a `snapshot`. Its `feed` is complete and has no `retained`.
   Revisions are nonnegative safe integers, including zero.
2. An `update` needs the current revision as `baseRevision` and a higher
   `feed.revision`. Intermediate revisions may be coalesced. Keep exactly
   the inclusive `feed.retained` range of frozen items by first and last ID
   in presentation order. The last must match the reader's last frozen ID.
   Discard the previous live tail, append the supplied items and reject
   collisions. Send a snapshot if no range survives.
3. Ignore duplicate or older revisions. A missing base, invalid range or
   end ahead of the reader requires a fresh full snapshot. Retain the last
   good view, refuse further deltas and request a full refresh through the
   host. Accept an equal or newer full revision during recovery. Reject
   foreign events and malformed messages without advancing state.
4. An `end` records the final known `revision` with reason `exited` or
   `disconnected`. Seal this epoch only at the reader's revision. Preserve
   any unfinished command and unknown exit status. Replaying a recording
   never sends input or triggers host actions.

## Interpret semantic payloads

Feed version 2 is independent of the envelope. Integration can be `pending`,
`active` or `unavailable`. Keep the ordinary grid for unsupported shells
and alternate screens. A command has a phase, text, logical output lines,
truncation flags and nullable working directory, cursor offset and exit
status. Optional duration is in milliseconds. Unknown exit is null. A
non-null cursor is a Unicode code point offset within an editing command.
Shell output is frozen text outside a command. Ignore unknown payload fields.

IDs are positive safe integers unique within the history. Preserve display
order even when IDs decrease. A snapshot holds at most 200 frozen results
plus one editing or running command at the end. Each item has at most 2,000
lines and 1,048,576 UTF-16 code units of output. Across the view allow
14,000 lines and 10,485,760 output units including live output. Commands
and directories each allow 65,536 units. Producers may truncate earlier
and must indicate truncated commands or output.

## Choose the live view

The [headless selector](../src/shittyui/core/liveSurface.ts) combines a
validated feed with the terminal modes from the same attachment. Ordinary
VT bytes go to the host's terminal emulator. Feed events remain semantic.

| Evidence in ShittyUI mode                                             | Presentation                                                                                              |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Alternate screen or mouse tracking active                             | Full HTML grid with the host's terminal input routing, even if an old prompt is still visible in the feed |
| Active integration with exactly one live editing command at the tail  | Shell-owned prompt and conversation, including a multiline editing buffer                                 |
| Active integration with one running tail on the primary screen        | Full HTML grid in that command's card                                                                     |
| Missing, stale, ambiguous or unavailable integration, or no live tail | Full HTML grid as soon as a decoded screen is available                                                   |

Keep the current screen rigid, including blank cells and rows above a hidden
or moving cursor. The host can replace a screen at any redraw. Resize the PTY
and let the program repaint. Keep completed logical output available for reflow.
Pass a null feed during recovery. A screen switch changes presentation only.
Use a process event or the integrated shell lifecycle to end a command.
Never infer that from a keystroke, the program's name or displayed text.

## Adapt an explicit task

`mise run build:shittyui` writes a private ESM module and license into
`target/shittyui/`. The embedding host supplies React and installs the
exported `readerStyles` inside the reader's shadow root. For one serial
queue of host-owned tasks, use a fresh `TaskFeed` per session and epoch.

1. Call `start(command, directory)` when the host launches a task. Keep
   the last item's ID and render the returned snapshot.
2. Call `finish(id, result)` exactly once with the host's captured output,
   duration and exit or signal. Use `{ error }` for a launch failure.
3. Render the new snapshot. The adapter retains up to 32 jobs, 400 lines per
   job and 65,536 UTF-16 units per stream. It marks discarded output. Separate
   stderr follows stdout and cannot establish interleaving. For a merged PTY
   pass its logical output as stdout and leave stderr empty.

Keep terminal frames on the grid path. A job name alone cannot authorize
command reuse. This adapter does not launch commands or survive a host restart.

## Check another implementation

Validate each data structure against the JSON Schemas. Apply the semantic
rules above as a separate step, including UTF-16 limits where schema length
counts Unicode code points. The [vectors](../src/shittyui/protocol/vectors.json)
contain offer pairs of expected validity and data, valid events, structurally
invalid events and `runtimeInvalid` events that pass schema checks but fail
the decoder. Verify the recording in order, then drop the first update to
test recovery. Schema validation alone cannot verify ordering or state.

The `agreements` vectors also pair expected validity with data. Each
`streams` case uses a new reader bound to the recording's first event and
the case's agreement. Each step gives the zero-based recording index,
delivery outcome, resulting revision and available actions in feature order.
`rejected` means a protocol error. The last good view survives a rejection.
Replay the indicated indexes literally, including gaps and duplicates.

## Use the headless reader

For a live feed, construct a `FeedReader` with the expected identity and
the agreement from `negotiateFeed`. Call `receive` for every event. On
`refresh`, ask the host for a snapshot and disable input until recovery.
`ignored` leaves the view unchanged. On `ended`, stop all controls.
Treat messages and returned snapshots as immutable. Discard the reader
when the attachment changes.

Check `reader.canOffer(action)` before rendering a control and again when
handling it. This excludes every action before the first snapshot, while
recovering and after end. Copy and share otherwise require their negotiated
feature. Input also needs active integration and a live tail. Reuse and
completion need an editing tail. The host remains responsible for foreground
terminal mode, authorization, valid text and user intent. A successful check
never dispatches input. The playback playground hides copy controls during
gaps and after end.

For local playback, `replayFeed(events, agreement, count)` reconstructs
a prefix of a recording of up to 512 events. The initial snapshot sets
identity. The example below seeks to the failing test.

```ts
import { negotiateFeed, replayFeed } from "./shittyui/core";

const agreement = negotiateFeed({ versions: [1], features: ["updates"] }, [
  "updates",
]);
if (agreement) {
  const reader = replayFeed(events, agreement, 3);
  console.log(reader.snapshot?.items.at(-1));
}
```

Use `parseRecording(text, agreement)` for a complete local JSON array.
It accepts up to 262,144 UTF-16 code units and 512 events. A recording
must advance in order. A gap, stale message, foreign attachment, event
after end or unnegotiated update rejects the entire import with the event
number. A live reader can instead ignore duplicates and request recovery.

Each indexed step exposes a validated event and the resulting snapshot.
Seeking is an array lookup. Frozen history items are shared across steps.
The event reader owns its accepted data, discards unrecognized payload
fields and freezes its snapshots. Callers can reuse their input objects.
The lower-level native decoder still borrows its payload from the host.
