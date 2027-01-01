# Patched pion/stun

This is [pion/stun](https://github.com/pion/stun) 3.1.0 (MIT) without its tests
and tools. The only source change is in `xoraddr.go`. It moves the length check
ahead of the first read, as in
[pion/stun#278](https://github.com/pion/stun/pull/278), which fixes
[GHSA-34rh-wp3j-6cxc](https://github.com/advisories/GHSA-34rh-wp3j-6cxc).

Delete this directory and its `replace` line in `netbird/go.mod` once NetBird
supports pion/stun 3.1.5 or later.
