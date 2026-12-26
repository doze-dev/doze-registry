# doze-registry

The list of modules that [doze](https://github.com/doze-dev/doze) can install, and the workflow that signs it. A module
is a program doze downloads and runs for you. There are two: `aws`, from
[doze-cloud](https://github.com/doze-dev/doze-cloud), and `kafka`, from
[doze-broker](https://github.com/doze-dev/doze-broker).

The programs are not here. They are files on those repositories' GitHub releases. The registry says where each one is
and what its SHA-256 must be, and signs that. The result is a handful of small static files at
`https://registry.doze-dev.com`:

```console
$ curl -s https://registry.doze-dev.com/doze/kafka/index.yaml | tail -3
channels:
  stable: 0.2.10
signature: dhq18h/Fz87ODrXu/VWPJ+CZF5f7Agcjsbgg2hmp3fRjnygJE6FNx47l+zBXV7pA/vbrIDCgOesBkZfGbX5wBA==
```

The registry also has one file about doze itself: `latest.yaml`, which names the newest release. doze looks at it once a
day, to tell you when there is something newer. It appears with the first release that is announced.

To read about the modules themselves, go to [doze-dev.com/registry](https://doze-dev.com/registry/).

## What it promises

- **doze runs only what was signed here.** The public key is built into doze. A download whose bytes are not the signed
  ones is refused, whoever served it.
- **A published version stays as it is.** Its files, their addresses and what it says it needs are never changed, so an
  old `doze.lock` still gets the same bytes. The one exception is a version that is
  [withdrawn](docs/releasing.md#withdrawing), and its number is never used again.

It does not promise that a module is free of faults, or that somebody here looked at it. It signs what the module's own
repository released. [How it works](docs/how-it-works.md#what-a-signature-does-not-tell-you) has the limits.

## Check it yourself

In a project that uses a module, doze compares every line of `doze.lock` with the signed list:

```console
$ doze modules verify
registry key ed25519 c02f…4b (built into this doze)
✓ kafka 0.2.10  sha256 e320…db1f matches the signed index (not downloaded here)
  1 of 1 verified on aarch64-apple-darwin
```

Or check the whole registry, with [bun](https://bun.sh) and Node 20 or newer:

```console
$ git clone https://github.com/doze-dev/doze-registry && cd doze-registry
$ bun install --frozen-lockfile
$ bun run validate
✓ registry valid: 1 namespace(s), 2 module(s), 81 signed artifact(s)
```

## Read on

- [How it works](docs/how-it-works.md): the files, the two signatures, what doze checks, and the key
- [Releasing](docs/releasing.md): how a version gets in, how one is withdrawn, how a new doze is announced
- [CONTRIBUTING.md](CONTRIBUTING.md): run it, test it, change it

## Licence

Apache License 2.0: see `LICENSE` and `NOTICE`.
