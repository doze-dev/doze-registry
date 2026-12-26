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
serial: 20261226143005             # when it was signed, in UTC
seal: bBn2c9Uj…
```

## The signatures

All are ed25519, made with the same key.

- **`sig`, one for each file**, is over the file's SHA-256, written as lowercase hex. It covers what doze will run.
- **`seal`, the last line of the index**, is over every byte of the file before that line. What is signed is the words
  `doze index ` and the SHA-256 of those bytes, as lowercase hex. The words are there so that a checksum that a module's
  release states can never pass for a seal. `scripts/seal.mjs` is the exact rule.
- **`signature`, for the first dozes**, which do not know the seal. It covers `module`, `namespace`, `releases` and
  `channels`, and not a release's `doze` or the `serial`. It is over the SHA-256 of those fields as JSON, with sorted
  keys, no spaces and empty optional fields left out (`canonicalIndexPayload` in `scripts/lib.mjs`). Nothing can be
  added to it: those dozes would refuse every index.

The seal is over the bytes and not over fields, so a field added later is covered as well, also for a doze that does not
know it. The other side of it is that a copy of an index has to be the same byte for byte. `.gitattributes` keeps git
from changing the line endings.

`latest.yaml` has one signature, with the same key, over the words `doze latest ` and the SHA-256 of `news`, `security`
and `version` as JSON with sorted keys. doze ignores a file whose signature is wrong, and an old one that names an older
doze than it has heard of.

## The serial

An old index has a good seal too. So each index has a serial that is higher than the last one's: the time it was signed,
in UTC, as `YYYYMMDDhhmmss`. doze keeps the highest serial it has seen of each module, for each address of a registry,
in `registry-seen` in its home folder. It does not choose a version from an index with a lower one.

An index that says nothing new keeps its serial, so signing everything again changes no file. There is no date after
which an index stops counting: a registry nobody touches for a year goes on working, and so does a machine with no
network.

doze has its own code for the same scheme. A file with a throwaway key and known signatures,
`scripts/testdata/conformance/fixture.json`, is in both repositories, and each tests itself against it.

## What doze checks

When a project needs a module that `doze.lock` does not name yet, doze:

1. fetches `index.yaml`, checks its seal with the key built into doze, and refuses it if this machine has seen a higher
   serial at that address;
2. takes the stable version if this doze can run it and it has the engine that `doze.hcl` asks for, otherwise the
   newest version of which both are true;
3. downloads the file for this system, and refuses it unless its SHA-256 is the one in the index and its own signature
   is good;
4. writes the version and the checksums for every system to `doze.lock`.

From then on the lock decides. A new version here changes nothing for the project until somebody runs
`doze modules upgrade`. If the machine already has the program, doze does not ask the registry at all. If it has to
download it again, the file must match the lock's checksum as well as the signature. An older index will do for that,
because the lock has already decided which file it is.

This is what somebody sees when the index was changed after it was signed:

```console
$ doze modules verify
registry key ed25519 c02f…4b (built into this doze)
✗ kafka 0.2.10  the registry's index for kafka is refused: its signature does not match the registry key built into this doze
  0 of 1 verified on aarch64-apple-darwin
error[DZ0202]: the registry's index for kafka is refused: its signature does not match the registry key built into this doze
  from registry.doze-dev.com; nothing from it was used
  fix: do not work around this: report it with doze bug
```

So the host cannot change anything. You can point doze at a copy with `DOZE_REGISTRY`, which takes an address or a
folder, and the checks are the same. Each address and each folder has a serial of its own in `registry-seen`, so a copy
may be behind the registry it was made from. That is also true of a list of addresses: when the first does not answer,
the next is held only to what doze has seen at that one. A copy from before the seal is refused: make it again.

## What a signature does not tell you

- **Who built the file.** The workflow signs the checksums that a module's release states. It does not build anything
  or compare the file with the source. Whoever can put files on the `kafka` release of doze-broker, or the `aws` release
  of doze-cloud, can get them signed.
- **That the index is the newest.** A host that serves the same old index to a machine that never saw a newer one can
  hide what came after it, a security fix included, for as long as it goes on. The same is true of a doze home that is
  new, or that came back from an old backup. Neither the host nor the age of the index gives it away: `serial` says when
  it was signed, and you can compare that with this repository. The host cannot change what a version contains.
- **That `meta.yaml`, `index.json` and `keys.json` are ours.** They are not signed. doze shows the first, looks for
  names in the second, and runs nothing because of them.

## The key

The private key is in one place that this repository knows of: its GitHub Actions secret `DOZE_SIGNING_KEY`. GitHub does
not show a secret again once it is saved. The modules' repositories do not have it.

doze trusts one key and has no list of revoked ones, so a new key means a new release of doze. An index has room for one
signature and one seal. Once it is signed with a new key, every doze that is older refuses it, and can only run modules
already on the machine.

- **If the key were lost**, nothing already published would break, because checking needs only the public key. No new
  version could be signed until a doze with a new key is out.
- **If it leaked**, its holder could sign a file that every doze accepts. They would still have to get an index to
  somebody's machine, by controlling the registry's host, this repository or the person's `DOZE_REGISTRY`. A project
  with a lock would refuse a changed file for the version it names.

Tell the maintainers of a leak privately, as [SECURITY.md](../SECURITY.md) says.
