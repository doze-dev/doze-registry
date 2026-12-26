# doze-registry: rules for coding agents

The signed list of doze's modules, `aws` and `kafka`, and the workflows that sign and serve it. Read
[docs/how-it-works.md](docs/how-it-works.md) for the files and signatures, [docs/releasing.md](docs/releasing.md) before
touching a workflow or `withdrawn.yaml`, and [CONTRIBUTING.md](CONTRIBUTING.md) for the commands. This file has only
what those leave out.

## Never

- Edit `index.yaml` or `latest.yaml`, or regenerate `scripts/testdata/conformance/fixture.json` to make a test pass.
- Print, copy or ask for a secret's value, or commit one. `*.secret.key` is ignored by git.
- Start `publish.yml`, `announce.yml` or `deploy.yml`, or merge: each changes what every doze reads. A person does
  that.
- Change a byte of a sealed index, its line endings included, or put an older one back: doze refuses both.
- Give a withdrawn version's number to anything, or remove an entry from `withdrawn.yaml`.

## Checking

- Before a push: `bun scripts/validate.mjs --against=origin/main`, `bun run test:conformance`, `bun run test:latest`,
  `bun run test:publish` and `bun run build`.
- `bun run <script>` starts Node. `keygen`, `publish` and `latest` must run under it: some versions of bun derive a
  wrong public key from an ed25519 private key. The scripts test for that when they start. Keep that test.
- The two jobs that sign install only `yaml`, at the version in `bun.lock` and without install scripts, and only the
  signing step gets the key. Keep both: whatever that step loads can read the key.

## Where a change needs a second change

- The signing scheme or the fixture: doze's `crates/doze-fetch/src/registry` and
  `crates/doze-cli/tests/fixtures/conformance.json`. The two fixtures are the same byte for byte.
- `registry/doze/keys.json`: the key built into doze (`registry/signed.rs` there) and `COMPILED_KEY` in
  `scripts/domain-check.mjs`. It takes a release of doze.
- `latest.yaml`'s fields: `registry/latest.rs` in the same folder of doze.
- A module added or removed: `EXPECTED` in `scripts/domain-check.mjs`.
- `registry/doze/<module>/meta.yaml` comes from the module's release and is overwritten by the next one. Change it in
  the module's repository. doze-website's `scripts/sources.ts` reads it.

## Style

Tools are JavaScript for bun and Node, never Python. British spelling in docs. The products are doze, doze-cloud and
doze-broker; Kafka and AWS are named only as what they are compatible with. Never `git stash`: every worktree of a clone
shares one stash.
