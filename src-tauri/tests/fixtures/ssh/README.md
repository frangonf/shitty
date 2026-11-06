# Synthetic SSH-key fixture

`encrypted_ed25519` and its public key were generated only for automated tests.
The passphrase is `test-only`. This key must never authorize a real account.

The fixed public fingerprint is checked independently by the Rust tests. No
credentials or user keys were copied into this fixture.
