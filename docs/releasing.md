# Releasing

How a version of a module gets from its own repository to somebody's doze, how one is taken out again, and how people
hear of a new doze. Nobody here edits an index by hand: any change breaks its signature, and only the workflows have the
key.

## How a version gets in

1. **The module's repository releases it.** doze-broker and doze-cloud each build and test their module when a tag is
   pushed. They add the files to one GitHub release that is named after the module
   ([`kafka`](https://github.com/doze-dev/doze-broker/releases/tag/kafka),
   [`aws`](https://github.com/doze-dev/doze-cloud/releases/tag/aws)) and that always stays. The files go first and the
   release's own `index.yaml` last, so a version is never listed before it can be downloaded.
2. **`publish.yml` finds it.** This workflow runs on a schedule. `scripts/due.mjs` reads the index on each module's
   release and looks for a version the registry does not have. It also has an index signed that has no seal yet, or that
   still has a withdrawn version.
3. **It signs.** `scripts/publish.mjs` writes each file's full address, signs each checksum, then signs the index and
   seals the file with [a new serial](how-it-works.md#the-serial). It leaves out a version that was withdrawn. It
   refuses one that is already published and now looks different, and a release whose `stable` is lower than ours. A
   version that the release no longer lists is kept, if our last index still has a good signature.
4. **It checks its own work.** Every signature is checked, the index is compared with the one before, and every file of
   every version is downloaded and its SHA-256 compared. If this fails, nothing is committed.
5. **It commits to `main` and starts `deploy.yml`**, which puts the files online. Caches keep an index for a minute.

The schedule says once an hour, but GitHub leaves out most of the runs: expect to wait three to ten hours. A maintainer
can start it at once:

```sh
gh workflow run publish.yml -R doze-dev/doze-registry -f modules="kafka"
```

Without `modules` it signs all of them again, which changes nothing if there is nothing new.

If one of two modules cannot be published, the other still is, and the run ends red and names the one that failed. "A
published artifact changed" means that the module's repository built the same version twice. Release a higher version
there.

## When an older index went online

After a mistake the registry may serve an older `index.yaml` than before: a commit was reverted, or an old deployment was
put back in Cloudflare. Every doze that saw the newer one then refuses it, and says that it is older than one the machine
has seen. Projects with a lock go on working, and new ones cannot start with that module.

- **If the newer index was right**, put it back. Run `deploy.yml` if this repository still has it, and otherwise
  `publish.yml`, which adds what the release has and gives it a new serial.
- **If the older one is right**, some versions in the newer one are bad. [Withdraw them](#withdrawing): the next
  `publish.yml` makes an index without them, with a new serial. Do not revert the commit that added them. The pull
  request would go red, because the serial goes back, and the schedule would sign the same versions again.
- **If the older index is already on `main`**, and it is right, have it sealed as it is:

  ```sh
  gh workflow run publish.yml -R doze-dev/doze-registry -f modules="kafka" -f new_serial=true
  ```

  With `new_serial` the module's release is not read. It says nothing about the versions that are missing, so withdraw
  them as well, or the next scheduled run signs them again.

Nobody has to do anything on their machine. The serial is the time, so it is above every earlier one, also when this
repository no longer knows what was online.

Two things keep it from happening. `validate --against` refuses an index that changed without a higher serial, and one
whose `stable` went back to an earlier version that is not withdrawn. And before a deploy sends anything,
`scripts/live-check.mjs` compares it with what is online, and stops if that is newer.

## Going online

`deploy.yml` runs on every push to `main`, so merging a pull request puts it online. It runs `bun run build` and sends
`dist/` to the Cloudflare Pages project `doze-registry`, which serves `registry.doze-dev.com`. Deploys run one at a time,
and each takes `main` as it is when its turn comes. A run that waits is dropped when a later one is asked for.

The website keeps its own copy of what its module pages say. After a release, run `bun run data` in
[doze-website](https://github.com/doze-dev/doze-website) and commit the result.

`scripts/domain-check.sh` looks at the result from outside. It checks the registry's files, headers and signatures, that
every download address answers, and doze's website and installers. It only reads. `--deep` also downloads every file and
compares its checksum.

| Secret | Used by | |
|---|---|---|
| `DOZE_SIGNING_KEY` | `publish.yml`, `announce.yml`; in each, only the step that signs | the private key ([what rests on it](how-it-works.md#the-key)) |
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | `deploy.yml` | sending `dist/` to Cloudflare Pages |
| `WEBSITE_DISPATCH_TOKEN` | `deploy.yml` | optional: tells doze-website's repository of a deploy. Without it the step is skipped |

## Withdrawing

**A bad version is normally fixed by a higher one.** New projects get the higher one at once, and the others when they
run `doze modules upgrade`. Withdrawing is for a version nobody should be able to download again.

`withdrawn.yaml` is the record. Each entry has the module, the date, the versions and the reason. The versions it lists
may be missing from the registry, and nothing else may. They can never be published again, so a module that comes back
starts above them.

To take out some versions of a module that stays:

1. add them to `withdrawn` in `withdrawn.yaml`, in a pull request. `index.yaml` is not touched: `validate` says that the
   versions are still there, and passes;
2. after the merge, run `publish.yml` for the module, or wait for the schedule. It makes an index without them, whatever
   the module's release lists, and `stable` is the highest version that stays.

To take out a whole module, in one pull request:

1. delete its folder under `registry/doze/`;
2. add its versions to `withdrawn` in `withdrawn.yaml`;
3. add an entry under `instead` in the same file, saying what to run in its place. The build makes a page of it at the
   module's old address. `bun run validate` fails while it is missing.

What somebody with a withdrawn version in their `doze.lock` sees:

| | |
|---|---|
| the program is on their machine | it goes on running. Nothing stops it from here |
| it is not | doze does not start it: the version "is no longer published", or the module "is not published in the registry" |
| `doze modules verify` | fails, and names the module |

The files stay on GitHub, where whoever has the address can still get them.

## Announcing a new doze

doze learns of its own new version from `latest.yaml`. A maintainer writes it with the workflow `announce`, after the
release is out:

```sh
gh workflow run announce.yml -R doze-dev/doze-registry -f version=X.Y.Z -f news="What is new, in one line"
```

`-f more_news="…"` adds a second line, and `-f security=true` says that it fixes a security problem. A line has at most
100 characters. `scripts/latest.mjs` refuses a version that is not a published release of doze-dev/doze with files, and
one older than the last that was announced. Then the workflow commits the signed file and starts the deploy.

## Do not delete old releases

Each address in an index is fixed for good. The older versions of both modules are on the releases `kafka` and `aws` of
doze-dev/doze, not of the repositories that release them now. Their addresses say `doze-rs`, that repository's earlier
name, and GitHub sends them on. That ends if anybody creates a new repository called `doze-rs`.
