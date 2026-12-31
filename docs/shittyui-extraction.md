# Try ShittyUI outside the SSH client

See the [test matrix](review.md) for the default SSH build and optional integrations.

Start with `mise run install` in this checkout, then run `mise run dev:reader`.
Open [the example](http://127.0.0.1:1422/) on the same machine. For a remote
checkout, forward that port over SSH. The preview listens on loopback.
It uses sample output only. No account, manager, gateway or mobile build is required.

1. Find the failed test in the left reader. Open **Search history**, type
   `UTC` and pin the match. Toggle **Dark theme** with the search still open.
2. Open search in the right reader. It starts with no query or pins. Inspect
   the change from local time to UTC and the passing retry.
3. At phone width the readers stack vertically. Check scrolling and keyboard
   focus within each reader. Reload to clear both readers' local state.

Use `mise run build:reader` for a static copy in `target/reader/`. The
[example](../src/shittyui/consumer/) is three files. The [builder](../scripts/build-reader.ts)
copies them into a temporary project, installs the two local archives offline
and links the host's React and React DOM. Vite builds that temporary project
without the app's config, plugins, aliases or environment files.

## Choose a package

Run `mise run pack:shittyui`. The output in `target/shittyui-pack/` contains
private ESM tarballs with declarations, documentation and the AGPL license.
Install the matching core with each optional package. These names are local
to this workspace. No packages have been published by this extraction.

| Package                                              | Provides                                                                 | Host supplies                                                   |
| ---------------------------------------------------- | ------------------------------------------------------------------------ | --------------------------------------------------------------- |
| [@shittyui/core](../src/shittyui/core/README.md)     | Snapshot validation, replay, history, job evidence and protocol fixtures | Source identity, attachment lifetime and trusted input channels |
| [@shittyui/react](../src/shittyui/react/README.md)   | Conversation, job and tool readers plus compiled styles                  | React, layout, optional actions and live surfaces               |
| [@shittyui/xterm](../src/shittyui/xterm/README.md)   | Task markers and navigation to a surviving row                           | xterm.js, task events and retained output                       |
| [@shittyui/potty](../src/shittyui/project/README.md) | Job labels, output links and opt-in transcript lookup                    | An authorized lookup by ID                                      |

For an existing React app, copy the matching core and React archives into
an empty `vendor/shittyui/` directory in that app and run the following
command from the app root. Keep a single version of each archive.

```sh
pnpm add ./vendor/shittyui/shittyui-core-*.tgz ./vendor/shittyui/shittyui-react-*.tgz
```

See the [React mount example](shitty-ui-platform.md#embed-the-react-reader).
For an attachment change, supply fresh reading memory and a new React key.
A static recording grants no authority to run a command. Keep live grid
rendering, clipboard writes, terminal input, sharing and permission prompts
in the host. A Potty gateway enabled for tasks can grant execution even when
a component only receives a transcript function. Keep that link private.

## What stays in each project

- **Shitty** owns SSH, Mosh, NetBird, the PTY connection, live VT grid, Tauri,
  Gboard and native credentials. A normal SSH login uses the account shell.
  The experimental conversation and remote zsh bootstrap require
  `VITE_SHITTYUI_PREVIEW=1 mise run dev`. Existing Pi and job inspectors
  still use shared tool and output readers. The app also uses core helpers.
- **Potty** owns PTYs, session control and retention. The project demo
  and offline Linux guest both use the packaged SDK exports. Potty owns
  the guest shell, command boundaries and optional text capture.
- **ShittyUI** owns the portable history model, readers and optional adapters.
  Test the archives with `mise run test:tooling`. The package test runs a
  Node consumer without React, builds the browser example before adding
  adapters, then checks the adapter imports, server rendering and strict
  TypeScript declarations. The legacy `mise run build:shittyui` bundle includes
  Shitty-specific helpers and a grid for local experiments.

## Before moving to a separate repository

1. Keep the four package entry points, schemas, fixtures, example and
   consumer tests together. Leave the host demos, legacy bundle, Rust feed
   producer and platform integrations in Shitty. The project and xterm
   directories currently contain both adapters and demo entry points.
   Their package TypeScript configs define the exported modules.
2. Have a second app install the archives and test real attachment changes,
   selection, accessibility and mobile text input. Keep the independent
   copy of the Rust producer fixture in sync through a versioned test.
3. Review ownership, license obligations and package names before any
   distribution. Version the feed separately from library releases. Switch
   the host to versioned dependencies before removing the workspace sources.
