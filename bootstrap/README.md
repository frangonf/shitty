# bootstrap/

Remote shell integration scripts (M2).

Plan: adapt Warp's `app/assets/bundled/bootstrap/` scripts (bash, zsh,
fish) — AGPL-3.0, same license as this repo — so the remote shell emits
OSC 133 prompt/command marks and OSC 7 cwd from the first prompt. The
SSH session injects them right after authentication, before the first
interactive prompt renders.

Every script here must pass `mise run lint:bootstrap` (shellcheck).
