# Contributing

Most changes here are made by the workflow that signs releases. What people change is the scripts, the workflows and the
docs. A fault in a module belongs in its own repository: [doze-cloud](https://github.com/doze-dev/doze-cloud/issues) for
`aws`, [doze-broker](https://github.com/doze-dev/doze-broker/issues) for `kafka`. Security problems go through
[SECURITY.md](SECURITY.md).

## Run it

You need [bun](https://bun.sh) and Node 20 or newer.

```sh
git clone https://github.com/doze-dev/doze-registry && cd doze-registry
bun install --frozen-lockfile
bun run build
```

`bun run build` checks everything and writes the site to `dist/`. To use it the way doze does, go to a project that has
a module and give doze that folder:

```sh
DOZE_REGISTRY=/path/to/doze-registry/dist doze modules verify
```

A folder has no redirects or headers. To see those, serve it as Cloudflare does:

```sh
bunx wrangler pages dev dist --port 8788 --compatibility-date 2026-07-01
curl -i http://localhost:8788/doze/kafka/index.yaml
```

## Check

| Command | |
|---|---|
| `bun run validate` | the shape of every file and every signature. No network |
| `bun scripts/validate.mjs --against=origin/main` | also that nothing published was dropped or changed |
| `bun run validate:remote` | also downloads every file and compares its SHA-256. Takes some minutes |
| `bun run test:conformance` | our signing gives the same bytes as doze's |
| `bun run test:publish` | what `publish.mjs` signs and refuses, with a throwaway key in a folder of its own |
| `bun run test:deploy` | that nothing older than what is online is sent |
| `bun run test:latest` | `latest.yaml` is signed as doze expects, and a changed one is refused |

CI runs them all on a pull request. `validate:remote` is the slow one, so leave it to CI unless you
changed it. If `test:conformance` fails, the code is wrong and not the fixture: doze has the same file and would refuse
what we sign.

You cannot sign for the registry without its key, but you can try `publish.mjs` with a key of your own, in a clone you
throw away: delete `registry/doze/keys.json`, make a pair with `bun run keygen doze`, and sign with that:

```sh
DOZE_SIGNING_KEY="$(cat doze.secret.key)" node scripts/publish.mjs doze/kafka \
  --release-base https://github.com/doze-dev/doze-broker/releases/download/kafka
```

Every module has to be signed again before `bun run validate` passes there. Never commit any of it.

## Where things are

| Path | |
|---|---|
| `registry/doze/` | what is served ([the files](docs/how-it-works.md#the-files)) |
| `withdrawn.yaml` | versions taken out, and what to run in place of a module that is gone |
| `scripts/lib.mjs` | signing, checking, and the comparison with the last index |
| `scripts/seal.mjs` | the seal over a whole index, and its serial |
| `scripts/validate.mjs`, `build.mjs` | the checks; `dist/` with its headers and redirects |
| `scripts/instead.mjs` | the page of a module that is gone |
| `scripts/publish.mjs`, `due.mjs` | signs a module's release; which modules the schedule signs |
| `scripts/live-check.mjs` | compares `dist/` with what is online, before a deploy |
| `latest.yaml`, `scripts/latest.mjs` | the newest doze, and what signs it. The file is there after the first `announce` |
| `scripts/keygen.mjs` | makes a key pair. No workflow uses it |
| `scripts/domain-check.sh` | looks at the public addresses from outside |

## Send it

Open a pull request against `main`. A merge goes online by itself, and GitHub does not stop a merge while a check is
red, so wait for `validate`.
