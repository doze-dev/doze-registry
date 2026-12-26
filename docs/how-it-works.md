# How it works

What the registry's files say, what is signed, what doze does with it, and what rests on the one key.

## The files

Everything about modules is under `registry/doze/`. `doze` is the namespace, and doze accepts no other.

| File | |
|---|---|
| `keys.json` | the public key. doze does not read it: it is there for people and other tools |
| `<module>/index.yaml` | every version, where its files are, and the signatures |
| `<module>/meta.yaml` | the module's description, shown by `doze modules docs <module>`. Not signed |
| `<module>/source` | the GitHub repository its releases are read from |

They are served as they are, without the `registry/` in front. The build adds `index.json`, a list of all modules
that `doze init` reads. It is not signed either.

`latest.yaml`, beside `registry/`, is about doze and not about a module: the newest version, one or two lines of news,
and whether it fixes a security problem. There is no such file until a release was
[announced](releasing.md#announcing-a-new-doze).

One version in `index.yaml` looks like this, with the long values cut:

```yaml
schema: 1
module: kafka
namespace: doze
releases:
  0.2.10:
    protocol: 2                    # how doze and the module talk; doze takes only its own number
    engines: ["1", "2", "3", "4"]  # the Kafka versions a project can ask for; aws has no such list
    artifacts:
      aarch64-apple-darwin:
        url: https://github.com/doze-dev/doze-broker/releases/download/kafka/kafka-plugin-0.2.10-aarch64-apple-darwin.tar.gz
        sha256: e3209533…
        sig: LjhkA4W5…
    doze: 0.3.0                    # the oldest doze that can run it
channels:
  stable: 0.2.10                   # what a new project gets
signature: dhq18h/F…
```

## Two signatures

Both are ed25519, made with the same key.

- **`sig`, one for each file**, is over the file's SHA-256, written as lowercase hex. It covers what doze will run.
- **`signature`, one for the index**, covers `module`, `namespace`, `releases` and `channels`: every address, checksum,
  protocol and engine, and which version is stable. It is over the SHA-256 of those fields as JSON, with sorted keys, no
  spaces and empty optional fields left out. `canonicalIndexPayload` in `scripts/lib.mjs` is the exact rule.

The field `doze` is outside the signature. Somebody who changes it can make a doze pass over a version, and cannot make
it run anything.

`latest.yaml` has one signature, made the same way with the same key, over `news`, `security` and `version`. doze
ignores a file whose signature is wrong. The worst an old one can do is keep quiet about a newer doze.

doze has its own code for the same scheme. A file with a throwaway key and known signatures,
`scripts/testdata/conformance/fixture.json`, is in both repositories, and each tests itself against it.

## What doze checks

When a project needs a module that `doze.lock` does not name yet, doze:

1. fetches `index.yaml` and checks its signature with the key built into doze;
2. takes the stable version if this doze can run it and it has the engine that `doze.hcl` asks for, otherwise the
   newest version of which both are true;
3. downloads the file for this system, and refuses it unless its SHA-256 is the one in the index and its own signature
   is good;
4. writes the version and the checksums for every system to `doze.lock`.

From then on the lock decides. A new version here changes nothing for the project until somebody runs
`doze modules upgrade`. If the machine already has the program, doze does not ask the registry at all. If it has to
download it again, the file must match the lock's checksum as well as the signature.

This is what somebody sees when the index was changed after it was signed:

```console
$ doze modules verify
registry key ed25519 c02f…4b (built into this doze)
✗ kafka 0.2.10  the registry's index for kafka is refused: its signature does not match the registry key built into this doze
  0 of 1 verified on aarch64-apple-darwin
error[DZ0502]: kafka: doze.lock does not match the signed registry
  fix: doze modules upgrade kafka pins again from the index, or restore doze.lock from git
```

So the host needs no trust. You can point doze at a copy with `DOZE_REGISTRY`, which takes an address or a folder, and
the checks are the same.

## What a signature does not tell you

- **Who built the file.** The workflow signs the checksums that a module's release states. It does not build anything
  or compare the file with the source. Whoever can put files on the `kafka` release of doze-broker, or the `aws` release
  of doze-cloud, can get them signed.
- **That the index is the newest.** An old index has a good signature too. A host that keeps serving one can hide a new
  version. It cannot change what a version contains.

## The key

The private key is in one place that this repository knows of: its GitHub Actions secret `DOZE_SIGNING_KEY`. GitHub does
not show a secret again once it is saved. The modules' repositories do not have it.

doze trusts one key and has no list of revoked ones, so a new key means a new release of doze. An index has room for one
signature. Once it is signed with a new key, every doze that is older refuses it, and can only run modules already on
the machine.

- **If the key were lost**, nothing already published would break, because checking needs only the public key. No new
  version could be signed until a doze with a new key is out.
- **If it leaked**, its holder could sign a file that every doze accepts. They would still have to get an index to
  somebody's machine, by controlling the registry's host, this repository or the person's `DOZE_REGISTRY`. A project
  with a lock would refuse a changed file for the version it names.

Tell the maintainers of a leak privately, as [SECURITY.md](../SECURITY.md) says.
