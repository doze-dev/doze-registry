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

CI runs all but the last on a pull request. `validate:remote` is the slow one, so leave it to CI unless you changed it.
If `test:conformance` fails, the code is wrong and not the fixture: doze has the same file and would refuse what we
sign.

You cannot sign without the key, so a change to `publish.mjs` cannot be tried from end to end on your machine. Say in
the pull request what you did try.

## Where things are

| Path | |
|---|---|
| `registry/doze/` | what is served ([the files](docs/how-it-works.md#the-files)) |
| `withdrawn.yaml` | versions taken out, and what to run in place of a module that is gone |
| `scripts/lib.mjs` | signing, checking, and the comparison with the last index |
| `scripts/validate.mjs`, `build.mjs` | the checks; `dist/` with its headers and redirects |
| `scripts/instead.mjs` | the page of a module that is gone |
| `scripts/publish.mjs` | signs a module's release |
| `scripts/sign.mjs`, `keygen.mjs` | sign a single file, make a key pair. No workflow uses them |
| `scripts/domain-check.sh` | looks at the public addresses from outside |

## Send it

Open a pull request against `main`. A merge goes online by itself, and GitHub does not stop a merge while a check is
red, so wait for `validate`.
