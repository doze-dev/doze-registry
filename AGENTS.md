# doze-registry: notes for agents and contributors

## What this repository is

The signed module registry for doze: small text files that say where each module's archives live and let doze verify
them, plus the scripts and workflows that sign releases into it. The files are served as static files from Cloudflare
Pages (project `doze-registry`) at `registry.doze-dev.com`, which the `doze` CLI reads. The archives are not here:
each `index.yaml` points at a GitHub release, and the signature is over the archive's SHA256.

It is one of several repositories:

| Repository | What |
|---|---|
| doze-dev/doze | the platform (CLI, app, daemon) and the module SDK |
| doze-dev/doze-broker | the kafka module, binary `doze-kafka` |
| doze-dev/doze-cloud | the aws module, binary `doze-aws` |
| doze-dev/doze-containers | the container engine |
| doze-dev/doze-examples | the example stacks |
| doze-dev/doze-registry | this one: signs module releases; `registry.doze-dev.com` |

In prose the products are doze, doze-cloud and doze-broker. Kafka, AWS and Docker are named only as what a product is
compatible with; modules and containers are parts of the platform.

## Layout

| Path | What |
|---|---|
| `registry/doze/keys.json` | the `doze` namespace's ed25519 public key |
| `registry/doze/<name>/index.yaml` | the signed index: releases, artifacts (`url`, `sha256`, `sig`), channels |
| `registry/doze/<name>/meta.yaml` | the module's docs prose, copied from its release |
| `registry/doze/<name>/source` | `owner/repo` whose release the module is signed from |
| `withdrawn.yaml` | versions taken out on purpose, each with a date and a reason; and what to run instead of a module that is gone |
| `scripts/lib.mjs` | the signing scheme, the history check, the withdrawals |
| `scripts/validate.mjs`, `build.mjs` | the gate; what assembles `dist/` (with `index.json`, `_headers`, `_redirects`) |
| `scripts/publish.mjs`, `sign.mjs`, `keygen.mjs` | sign a whole release; sign one artifact; make a namespace keypair |
| `latest.yaml`, `scripts/latest.mjs` | the newest doze, signed: what `doze` looks up once a day. Written by the workflow `announce`, run by hand after a doze release is out |
| `scripts/conformance-check.mjs` | the signing scheme against `scripts/testdata/conformance/fixture.json` |
| `scripts/domain-check.sh` | checks the public hosts from the outside (read-only) |
| `.github/workflows` | `validate.yml`, `publish.yml`, `announce.yml`, `deploy.yml` |

## Build and check

Needs bun and node. `package.json` maps the scripts to node, so `bun run <script>` and `npm run <script>` both run
them under node; `validate`, `build` and the checks also run directly under bun.

```sh
bun install --frozen-lockfile
bun run validate                              # offline: structure, the index signature, every artifact signature
bun scripts/validate.mjs --against=origin/main   # also: nothing published was dropped or changed
bun run validate:remote                       # also fetch every archive and compare its SHA256 (network)
bun run test:conformance                      # the signing scheme against the checked-in fixture
bun run build                                 # validate, then write dist/
scripts/domain-check.sh                       # the live hosts; --pages for *.pages.dev, --deep fetches archives
```

## Rules that will fail a review or CI

- The registry is append-only. A published release, artifact, `sha256`, `protocol` or `engines` is never dropped or
  changed, and a signed index entry's URL is never changed: `doze.lock` files name those bytes, and a cold cache
  fetches them again. `validate --against` and `publish` both refuse it. Publish a higher version instead.
- A withdrawn version never comes back. Taking something out needs an entry in `withdrawn.yaml` (module, date,
  reason, versions); new versions of that module go above the withdrawn ones. A module taken out as a whole needs an
  `instead` entry too: the build makes its page of it (`scripts/instead.mjs`).
- Do not edit `index.yaml` by hand: any change breaks its signature. It is written by `publish.mjs` or `sign.mjs`.
- Key operations (`keygen`, `sign`, `publish`) run under node. They self-test ed25519 at start and stop on a runtime
  that fails it; do not remove that test.
- No secret is ever committed. `*.secret.key` is ignored by git; `keys.json` holds the public key only, and it must
  match the key compiled into doze, which trusts that one and never a key it fetches.
- The conformance fixture has a twin in the SDK. If the check fails, fix the code; do not regenerate the fixture.
- `dist/` is built, never committed. Tooling is JavaScript on bun and node; no Python. British spelling in docs.
- Never `git stash` in a shared checkout (the stash is shared by every worktree); use a WIP commit.

## How a change lands

Open a pull request against `main`. `validate.yml` runs on every pull request with no label: `validate`, the
history check against the base commit, and `validate:remote`. There is no `ci` label and no merge queue, and `main`
has no branch protection or ruleset, so no check is required by GitHub: wait for `validate` to be green anyway, and
never merge red. Every push to `main` runs `validate.yml` again and `deploy.yml`, so a merge is a deploy.

## Publishing

- `publish.yml` signs. It runs hourly and pulls: for each module it reads the release index at the module's source
  (the `source` file, else `doze-dev/doze-rs`, the platform repository's earlier name) under the release tagged with
  the module's name, and signs any version the registry lacks.
- It also runs on a `repository_dispatch` of type `modules-published`, whose payload carries `modules` (the names),
  `versions` (name to the version the index must contain) and `sources` (name to `owner/repo`, remembered in the
  `source` file); and by hand: `gh workflow run publish.yml -f modules="<names>"` (`all` re-signs every module).
- For each module it runs `publish.mjs` (absolute artifact URLs, each artifact's SHA256 signed, then the index), then
  the history check and `validate:remote`. It commits `registry/` to `main` as `doze-registry-bot`, and starts
  `deploy.yml`. A module that cannot publish is put back as it was and fails the run after the others commit.
- `deploy.yml` runs `bun run build`, deploys `dist/` to the Pages project, then sends a `repository_dispatch` of type
  `registry-published` to the website's repository so it rebuilds its registry pages.
- Keys: the signing key exists only as this repository's Actions secret `DOZE_SIGNING_KEY`; the module repositories
  never hold it. The deploy uses the secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`, and the website
  rebuild `WEBSITE_DISPATCH_TOKEN` (without it that step is skipped). Never print or copy a secret's value.
- A local publish (`npm run publish <ns>/<name>`) needs the secret key in the environment: it is for its holder.

## Where to read more

- `README.md`: the index format, how doze consumes it, publishing and the deploy. Parts name older repositories.
- The header comment of each file in `scripts/` and `.github/workflows`; `withdrawn.yaml`; `SECURITY.md`.
