# Potty SDK type fixture

These declarations come from the [Potty SDK build](https://github.com/frangonf/potty/tree/4d1b7a008ffe2fa2c2500fba07e61512210abe9d)
under the included [MIT license](LICENSE). They let lint, TypeScript and CI
check the optional browser examples without a Potty checkout. They contain
no runtime code. Both demo builds check their actual packages again using
the types from each package's exports.

To refresh, run `pnpm build:sdk` in the matching Potty checkout. Replace
the `*.d.mts` files in `session/` and `react/` with the declarations from
the corresponding `packages/<name>/dist/` directories. Check the license,
update the source link and run both browser tests.
