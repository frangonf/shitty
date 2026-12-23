# Shitty and ShittyUI review · 14–20 December 2026

Use `review/mobile-freeze` and record `git rev-parse HEAD`. The implementation
at `e1c504c` combines [#85](https://github.com/frangonf/shitty/pull/85)
with main at `de831a2`. This reconciles the Vite, React plugin and Prettier
updates from #68 with the workspace additions. A green check on each original
PR alone does not test that combination.

Review #46–59 for input, keys, sessions, Pi and roaming. Review #60–66
and #69–78 for the terminal host, feed, examples and result handling.
Review #79–80 for Android NetBird, then #81–85 for the classic default
and private packages. The BOOX prototype #31 landed on `main` and is part of
this build. The Android hardware row covers its extra checks.

## Run in this order

After the [development setup](../README.md), run `mise run verify` and
`mise exec -- pnpm audit -r`. Use a disposable SSH account and test keys.
Test each build separately and record which preview setting was present.

| Build or surface                                              | Exercise                                                                                                                                             | Expected result                                                                                   |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Standard app, preview variable unset                          | Connect with ordinary SSH. Try a previously saved conversation preference. Type, scroll, resize and leave a full-screen application.                 | Account shell, classic grid, no zsh probe or view selector. The saved preference survives.        |
| [Independent reader](shittyui-extraction.md)                  | Run `mise run dev:reader`. Test pin, search and theme at phone and desktop widths.                                                                   | Each reader keeps local state. No shell, gateway or remote login.                                 |
| [Recording and xterm examples](shitty-ui-platform.md)         | Run `mise run dev:web`. Drop a recording update, recover a snapshot and clear xterm scrollback.                                                      | A stale delta cannot overwrite good state. Saved results survive lost markers.                    |
| Optional preview                                              | Run `VITE_SHITTYUI_PREVIEW=1 mise run dev` with a disposable zsh account, then one without zsh. Exercise editing, alternate screen and history.      | Only the opt-in build can launch the instrumented shell. Fallback works without zsh.              |
| [Potty project](shitty-ui-platform.md#inspect-a-host-project) | Build the matching SDK below. Run `mise run test:project` with Chromium in `CHROME`.                                                                 | Watch first, reopen a retained line and explicitly hand control back. No implicit task execution. |
| Android hardware                                              | Check Gboard, rotation, touch, reconnect, keys, NetBird, zmx, Mosh and Pi using the [acceptance list](roadmap.md#combined-acceptance-still-pending). | Record each separately. A desktop build or responsive layout cannot establish device acceptance.  |
| BOOX hardware, Android debug build                            | Choose **E-ink**. Exercise **Refresh display**, then each refresh option alone while scrolling, typing and leaving Neovim.                           | Text stays readable without stale rows or repeated flashes. The other options stay off.           |

Use [Potty](https://github.com/frangonf/potty) `main` at `30c9cfb` or later.
In its development shell run `pnpm build:sdk`. The default path is a sibling checkout named `potty`.
Otherwise set `POTTY_ROOT` to that checkout. Leave `POTTY_MODULES` unset
for this test. The separate
`mise run test:potty` experiment needs the local guest sources. The
private readers themselves require neither checkout nor credentials.

## Record and triage

Stop on a wrong-host action, credential exposure, input sent by an observer,
lost work or an unexpected shell change. Record the smallest synthetic
reproduction with no keys, private links, terminal contents or real notes.
Fix blockers on top of the candidate and rerun affected checks. Before
landing the original stack, update the behind-main root #46 and recheck
each parent change. Retain the dependency resolutions above when the
workspace commits meet #68.

| Commit and preview flag | OS and device | Scenario | Expected and observed | Result   | Issue or retest |
| ----------------------- | ------------- | -------- | --------------------- | -------- | --------------- |
|                         |               |          |                       | Untested |                 |
