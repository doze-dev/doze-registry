// publish — sign an entire module release into the registry.
//
//   DOZE_SIGNING_KEY="$(cat doze.secret.key)" \
//     npm run publish <namespace>/<name> -- [--release-base <url>] [--artifact-base <url>] [--new-serial]
//   (key operations run under node — see assertSigningRuntime in lib.mjs)
//
// --release-base sets where the release index.yaml is READ from (a file://
// folder that doze-module-release wrote works); --artifact-base sets the URL prefix WRITTEN for relative
// artifact names (defaults to --release-base) — so a locally built release can
// be signed against its canonical GitHub download URLs.
//
// Reads the module's schema-1 release index from the GitHub release named
// after it in the module's repository, rewrites every artifact URL to an absolute link, signs each artifact's SHA256 with the namespace key, and then
// signs the index itself — the index signature covers the release metadata
// (protocol, engine support, channels), so a compromised host can't change them.
// Last comes the seal (seal.mjs), over the whole file with its serial: a doze that
// has seen a higher serial refuses this one. Writes registry/<ns>/<name>/index.yaml.
//
// An index that says nothing new keeps its serial, and so every byte.
//
// --new-serial does not read the release: it seals the index that is committed as it
// is, with a new serial. It is the way out when an older index was put online and is
// the right one (docs/releasing.md).
//
// A withdrawn version (withdrawn.yaml) is left out, whether the release has it or the
// index before. That is also the only way `stable` can go back.
//
// It does NOT download the archives — it signs the SHA256 the release manifest
// already published (built by our own CI). `validate --remote` is the gate: it
// re-downloads each archive and confirms the SHA256 matches the signed value
// before anything is trusted or deployed.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { nextSerial, ours, seal, serialOf } from './seal.mjs';
import { privateKeyObject, sign, signIndex, parseYaml, toYaml, eachArtifact, publicFromPrivate, publicKeyObject, loadKeys, SCHEMA, SHA256, assertSigningRuntime, history, loadWithdrawn, older } from './lib.mjs';

assertSigningRuntime();

// Used without --release-base: doze-dev/doze by its earlier name, which holds the versions from
// before the modules had repositories of their own. publish.yml always passes --release-base.
const DEFAULT_RELEASE_BASE = 'https://github.com/doze-dev/doze-rs/releases/download';

const source = process.argv[2];
const baseFlag = argValue('--release-base');
const artifactBaseFlag = argValue('--artifact-base');
// --expect <version>: retry the index fetch until it contains this release.
// Release CI dispatches seconds after `gh release upload --clobber`, and the
// asset CDN can briefly serve the previous index — signing that would silently
// no-op the publish.
const expectVersion = argValue('--expect');
const newSerial = process.argv.includes('--new-serial');
if (!source) {
	console.error('usage: npm run publish <namespace>/<name> -- [--release-base <url>] [--artifact-base <url>]');
	process.exit(2);
}
const secret = process.env.DOZE_SIGNING_KEY;
if (!secret) {
	console.error('set DOZE_SIGNING_KEY to the namespace secret (PKCS8 base64 from keygen)');
	process.exit(2);
}
const [ns, name] = source.split('/');
if (!ns || !name) {
	console.error(`invalid source ${source}: want <namespace>/<name>`);
	process.exit(2);
}

// Guard: the secret must match the namespace's committed public key.
const keysPath = `registry/${ns}/keys.json`;
if (!existsSync(keysPath)) {
	console.error(`no ${keysPath} — run keygen for namespace "${ns}" first`);
	process.exit(1);
}
const pub = publicFromPrivate(secret);
if (pub !== loadKeys(keysPath).key) {
	console.error(`DOZE_SIGNING_KEY does not match ${keysPath} — wrong key for namespace "${ns}"`);
	process.exit(1);
}

const releaseBase = (baseFlag || `${DEFAULT_RELEASE_BASE}/${name}`).replace(/\/+$/, '');
const manifestUrl = `${releaseBase}/index.yaml`;
const dir = `registry/${ns}/${name}`;
const before = existsSync(`${dir}/index.yaml`) ? readFileSync(`${dir}/index.yaml`, 'utf8') : null;
// What is taken over from the index before gets our signature again, so it must have ours now.
if (before && !ours(publicKeyObject(pub), before)) {
	console.error(`${dir}/index.yaml was changed after it was signed; nothing is taken over from it. Put back the one from the last publish`);
	process.exit(1);
}
const prev = before && parseYaml(before);
if (newSerial && !prev) {
	console.error(`--new-serial: there is no ${dir}/index.yaml to seal`);
	process.exit(1);
}
// A withdrawn version never comes back, whatever the release index says.
const withdrawn = loadWithdrawn().byModule.get(source) ?? new Set();
if (withdrawn.has(expectVersion)) {
	console.error(`${source} ${expectVersion} was withdrawn (withdrawn.yaml) and may not be published again; release a higher version`);
	process.exit(1);
}

let idx = newSerial ? parseYaml(before) : null;
for (let attempt = 1; !newSerial; attempt++) {
	idx = parseYaml(await fetchText(manifestUrl));
	if (!expectVersion || idx?.releases?.[expectVersion]) break;
	if (attempt >= 12) {
		console.error(`${manifestUrl}: still has no release ${expectVersion} after ${attempt} attempts — is the release upload done?`);
		process.exit(1);
	}
	console.log(`waiting for ${name} ${expectVersion} to appear in the release index (attempt ${attempt})…`);
	await new Promise((r) => setTimeout(r, 10_000));
}
if (idx?.schema !== SCHEMA) {
	console.error(`${manifestUrl}: not a schema-${SCHEMA} module index (got schema ${idx?.schema ?? 'none'}) — rebuild the release with a current doze-module-release`);
	process.exit(1);
}
if (idx.module !== name) {
	console.error(`${manifestUrl}: index is for module "${idx.module}", expected "${name}"`);
	process.exit(1);
}
if (!idx.releases || Object.keys(idx.releases).length === 0) {
	console.error(`${manifestUrl}: index has no releases`);
	process.exit(1);
}
// The signer owns the namespace claim: whatever the release says, the signed copy
// carries the namespace the key actually belongs to.
idx.namespace = ns;

// Every artifact URL absolute first, as it will be signed: a release index names
// its archives relatively (doze-module-release writes the file name), and the
// registry's signed copy holds the absolute URL, so comparing before this would
// call every already-published version "changed" and refuse any second release.
const artifactBase = (artifactBaseFlag || releaseBase).replace(/\/+$/, '');
for (const { art } of eachArtifact(idx)) {
	if (art?.url && !/:\/\//.test(art.url)) art.url = `${artifactBase}/${String(art.url).replace(/^\/+/, '')}`;
}

// Nothing published is ever dropped or changed (lib.mjs history): a version the
// release index lacks, a release that lost its history, is carried over from
// the registry's signed copy; one whose bytes changed stops the publish.
if (prev) {
	const { carried, changed } = history(prev, idx);
	if (changed.length) {
		console.error(`${name}: a published artifact changed; versions are immutable, so bump the version instead:\n  ${changed.join('\n  ')}`);
		process.exit(1);
	}
	for (const { version, triple, art, release } of carried) {
		idx.releases[version] ??= { ...release, artifacts: {} };
		idx.releases[version].artifacts[triple] = art;
	}
	if (carried.length) console.log(`kept ${carried.length} published artifact(s) the release index no longer listed`);
}

const out = Object.keys(idx.releases).filter((v) => withdrawn.has(v));
for (const v of out) delete idx.releases[v];
if (out.length) {
	console.log(`left out ${out.join(', ')}: withdrawn (withdrawn.yaml)`);
	const newest = Object.keys(idx.releases).reduce((a, b) => (a && older(b, a) ? a : b), null);
	if (!newest) {
		console.error(`every version of ${source} was withdrawn (withdrawn.yaml); release a higher one, or take the module's folder out`);
		process.exit(1);
	}
	for (const [channel, head] of Object.entries(idx.channels ?? {})) if (withdrawn.has(head)) idx.channels[channel] = newest;
}
// A release that was made anew from an old copy would send everybody back.
const [stableWas, stableIs] = [prev?.channels?.stable, idx.channels?.stable];
if (stableWas && !withdrawn.has(stableWas) && (!stableIs || older(stableIs, stableWas))) {
	console.error(`${name}: stable would go from ${stableWas} back to ${stableIs ?? 'none'}. To take ${stableWas} back, list it in withdrawn.yaml`);
	process.exit(1);
}

const priv = privateKeyObject(secret);
let signed = 0;
for (const { triple, art, version } of eachArtifact(idx)) {
	art.sha256 = String(art?.sha256 ?? '').toLowerCase();
	// What is signed is this text, so it must be a checksum and nothing else.
	if (!SHA256.test(art.sha256)) {
		console.error(`${name} ${version} ${triple}: release manifest has no sha256`);
		process.exit(1);
	}
	art.sig = sign(priv, art.sha256);
	signed++;
}
// The serial and the seal are ours to give, whatever the release's index says.
delete idx.serial;
delete idx.seal;
idx.signature = signIndex(priv, idx);
const sealed = (serial) => seal(priv, toYaml({ ...idx, serial }));
const was = serialOf(prev);
let text = sealed(was);
const same = text === before && !newSerial;
if (!same) text = sealed(nextSerial(was));

mkdirSync(dir, { recursive: true });
writeFileSync(`${dir}/index.yaml`, text);
console.log(`✓ published ${source}: ${signed} artifact(s) + index signed${same ? ', nothing new' : ''} -> ${dir}/index.yaml`);

// The release also ships a meta.yaml (the module's description, which
// doze-module-release writes from what the module declares). Copy it in when present so the site can't drift
// from the code; keep whatever is committed when the release has none.
try {
	const meta = newSerial ? null : await fetchText(`${releaseBase}/meta.yaml`, { optional: true });
	if (meta) {
		writeFileSync(`${dir}/meta.yaml`, meta);
		console.log(`✓ copied generated meta.yaml -> ${dir}/meta.yaml`);
	}
} catch {
	// best-effort only
}

// fetchText reads a URL, with a file:// shortcut so a local release folder can be
// published/tested without a web server. With {optional}, a miss returns null
// instead of exiting.
async function fetchText(url, { optional = false } = {}) {
	if (url.startsWith('file://')) {
		try {
			return readFileSync(url.slice('file://'.length), 'utf8');
		} catch (e) {
			if (optional) return null;
			console.error(`reading ${url}: ${e.message}`);
			process.exit(1);
		}
	}
	const res = await fetch(url);
	if (!res.ok) {
		if (optional) return null;
		console.error(`fetching ${url}: HTTP ${res.status}`);
		process.exit(1);
	}
	return res.text();
}

function argValue(flag) {
	const i = process.argv.indexOf(flag);
	return i >= 0 ? process.argv[i + 1] : undefined;
}
