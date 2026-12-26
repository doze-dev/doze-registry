// validate — verify the registry is well-formed and every artifact is correctly
// signed by its namespace's publisher key: what doze asks for, the older ones and
// the newer, and more. One exception: an index that never had a seal gets a notice
// here and not an error, because only the publish workflow can make one. doze
// refuses such an index.
//
//   npm run validate            offline: structure + signatures (runtime-agnostic)
//   npm run validate:remote     also fetch each archive and re-check SHA256
//
// Exits non-zero on the first failure class found (CI gate).
import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { publicKeyObject, verify, verifyIndex, sha256Hex, loadKeys, parseYaml, eachArtifact, RAW_PUBKEY_BYTES, SCHEMA, SHA256, history, loadWithdrawn, older } from './lib.mjs';
import { isSealed, serialOf, serialTime, unseal } from './seal.mjs';
import { loadInstead } from './instead.mjs';
import { FILE as LATEST, problems as latestProblems } from './latest.mjs';

const remote = process.argv.includes('--remote');
// --against=<git ref> also checks that nothing published at ref was dropped or
// changed (lib.mjs history), that a changed index has a higher serial, that none
// lost its seal, that no `stable` went back and no withdrawn version came back: CI
// passes the commit before the change.
const against = process.argv.find((a) => a.startsWith('--against='))?.slice('--against='.length);
const errors = [];
const fail = (msg) => errors.push(msg);
const withdrawn = loadWithdrawn();
for (const p of withdrawn.problems) fail(p);
for (const p of loadInstead().problems) fail(p);
// The withdrawn versions that an index still has, as [module, version].
const toGo = [];

const root = 'registry';
const namespaces = existsSync(root)
	? readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)
	: [];

let nModules = 0;
let nArtifacts = 0;

for (const ns of namespaces) {
	const keysPath = `${root}/${ns}/keys.json`;
	if (!existsSync(keysPath)) {
		fail(`${ns}: missing keys.json`);
		continue;
	}
	let pub;
	try {
		const doc = loadKeys(keysPath);
		if (doc.namespace !== ns) fail(`${keysPath}: namespace "${doc.namespace}" != dir "${ns}"`);
		if (Buffer.from(doc.key, 'base64').length !== RAW_PUBKEY_BYTES) {
			fail(`${keysPath}: key is not a ${RAW_PUBKEY_BYTES}-byte ed25519 key`);
		}
		pub = publicKeyObject(doc.key);
	} catch (e) {
		fail(`${keysPath}: ${e.message}`);
		continue;
	}

	const modules = readdirSync(`${root}/${ns}`, { withFileTypes: true })
		.filter((d) => d.isDirectory())
		.map((d) => d.name);
	for (const name of modules) {
		const idxPath = `${root}/${ns}/${name}/index.yaml`;
		if (!existsSync(idxPath)) {
			fail(`${ns}/${name}: missing index.yaml`);
			continue;
		}
		nModules++;
		const file = readFileSync(idxPath);
		let idx;
		try {
			idx = parseYaml(file.toString('utf8'));
		} catch (e) {
			fail(`${idxPath}: ${e.message}`);
			continue;
		}

		// Schema-1 structure: identity, releases, channels.
		if (idx?.schema !== SCHEMA) {
			fail(`${idxPath}: not a schema-${SCHEMA} index (got ${idx?.schema ?? 'none'}) — re-publish the module`);
			continue;
		}
		if (idx.module !== name) fail(`${idxPath}: module "${idx.module}" != directory "${name}"`);
		if (idx.namespace !== ns) fail(`${idxPath}: namespace "${idx.namespace}" != directory "${ns}"`);
		const releases = Object.entries(idx.releases ?? {});
		if (releases.length === 0) fail(`${idxPath}: no releases`);
		const gone = withdrawn.byModule.get(`${ns}/${name}`);
		for (const [version, rel] of releases) {
			const where = `${ns}/${name} ${version}`;
			if (gone?.has(version)) toGo.push([`${ns}/${name}`, version]);
			if (!/^\d+(\.\d+)*$/.test(version)) fail(`${where}: release version is not a dotted number`);
			if (!Number.isInteger(rel?.protocol) || rel.protocol < 1) {
				fail(`${where}: missing/invalid plugin protocol`);
			}
			if (rel?.engines !== undefined && (!Array.isArray(rel.engines) || rel.engines.some((e) => typeof e !== 'string' || !e))) {
				fail(`${where}: engines must be a list of non-empty engine majors`);
			}
			if (!rel?.artifacts || Object.keys(rel.artifacts).length === 0) {
				fail(`${where}: release has no artifacts`);
			}
		}
		for (const [channel, head] of Object.entries(idx.channels ?? {})) {
			if (!idx.releases?.[head]) fail(`${ns}/${name}: channel "${channel}" points at missing release "${head}"`);
		}
		if (!idx.channels?.stable) fail(`${ns}/${name}: no "stable" channel`);

		// The index-level signature is what stops a compromised host from lying
		// about protocol/engine support or rolling a channel back.
		if (!idx.signature) fail(`${ns}/${name}: index is unsigned (no signature field)`);
		else if (!verifyIndex(pub, idx)) fail(`${ns}/${name}: index signature does not match ${ns}'s publisher key`);

		// The seal, over every byte of the file: what a newer doze checks.
		if (isSealed(file)) {
			if (unseal(pub, file) === null) fail(`${ns}/${name}: the index was changed after it was sealed, or sealed with another key`);
			if (!serialOf(idx)) fail(`${ns}/${name}: serial "${idx.serial}" is not a time as YYYYMMDDhhmmss`);
			else if (serialTime(idx.serial) > Date.now() + 86_400_000) fail(`${ns}/${name}: serial ${idx.serial} is in the future: the clock of whatever signed it was wrong`);
		} else if (idx.seal !== undefined || idx.serial !== undefined) fail(`${ns}/${name}: the seal is not the last line of the index`);
		else console.log(`! ${ns}/${name}: no seal yet, so a newer doze refuses it; run the workflow publish`);

		for (const { version, triple, art } of eachArtifact(idx)) {
			nArtifacts++;
			const where = `${ns}/${name} ${version} ${triple}`;
			if (!art?.url) fail(`${where}: missing url`);
			if (!SHA256.test(String(art?.sha256).toLowerCase())) fail(`${where}: sha256 is not a SHA-256`);
			if (!art?.sig) fail(`${where}: unsigned (no sig)`);
			else if (art?.sha256 && !verify(pub, art.sha256.toLowerCase(), art.sig)) {
				fail(`${where}: signature does not match ${ns}'s publisher key`);
			}
		}

		// meta.yaml is prose/docs only; engine support lives in the signed index.
		const metaPath = `${root}/${ns}/${name}/meta.yaml`;
		if (existsSync(metaPath)) {
			try {
				const meta = parseYaml(readFileSync(metaPath, 'utf8'));
				if (meta?.versions !== undefined) {
					fail(`${metaPath}: has a "versions" field — engine support belongs to the signed index (releases.<v>.engines); doze-module-release writes the file without it`);
				}
			} catch (e) {
				fail(`${metaPath}: ${e.message}`);
			}
		}
	}
}

// latest.yaml, once a doze release was announced: doze believes it only with a good signature.
if (existsSync(LATEST)) {
	try {
		const doc = parseYaml(readFileSync(LATEST, 'utf8'));
		for (const p of latestProblems(doc, publicKeyObject(loadKeys(`${root}/doze/keys.json`).key))) fail(`${LATEST}: ${p}`);
		const was = against && latestAt(against);
		if (was && older(doc.version, was)) fail(`${LATEST}: ${doc.version} is older than ${was}, which people were told of`);
	} catch (e) {
		fail(`${LATEST}: ${e.message}`);
	}
} else if (against && latestAt(against)) {
	fail(`${LATEST} is gone`);
}

for (const [name, version] of toGo) {
	// Only the workflow can take a version out, so it is still there in the pull request that withdraws it.
	if (against && !releasesAt(against, name)?.[version]) fail(`${name} ${version}: was withdrawn (withdrawn.yaml) and may not be published again; publish a new version`);
	else console.log(`! ${name} ${version}: withdrawn, and still here; run the workflow publish, which takes it out`);
}
if (against) checkHistory(against);
if (remote) await checkRemote(namespaces);

if (errors.length) {
	console.error(`✗ ${errors.length} problem(s):`);
	for (const e of errors) console.error(`  - ${e}`);
	process.exit(1);
}
console.log(`✓ registry valid: ${namespaces.length} namespace(s), ${nModules} module(s), ${nArtifacts} signed artifact(s)`);

async function checkRemote(namespaces) {
	for (const ns of namespaces) {
		for (const name of dirsIn(`${root}/${ns}`)) {
			const idxPath = `${root}/${ns}/${name}/index.yaml`;
			if (!existsSync(idxPath)) continue;
			const manifest = parseYaml(readFileSync(idxPath, 'utf8'));
			for (const { version, triple, art } of eachArtifact(manifest)) {
				const where = `${ns}/${name} ${version} ${triple}`;
				try {
					const res = await fetch(art.url);
					if (!res.ok) {
						fail(`${where}: archive ${art.url} -> HTTP ${res.status}`);
						continue;
					}
					const got = sha256Hex(Buffer.from(await res.arrayBuffer()));
					if (got !== String(art.sha256).toLowerCase()) {
						fail(`${where}: archive SHA256 ${got} != manifest ${art.sha256}`);
					}
				} catch (e) {
					fail(`${where}: fetching ${art.url}: ${e.message}`);
				}
			}
		}
	}
}

// The version latest.yaml named at ref, or null when there was no such file.
function latestAt(ref) {
	const listed = execFileSync('git', ['ls-tree', '--name-only', ref, LATEST], { encoding: 'utf8' }).trim();
	return listed ? parseYaml(execFileSync('git', ['show', `${ref}:${LATEST}`], { encoding: 'utf8' })).version : null;
}

// The releases of a module's index at ref; undefined when it had none.
function releasesAt(ref, name) {
	try {
		return parseYaml(execFileSync('git', ['show', `${ref}:${root}/${name}/index.yaml`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })).releases;
	} catch {
		return undefined;
	}
}

function dirsIn(p) {
	if (!existsSync(p) || !statSync(p).isDirectory()) return [];
	return readdirSync(p, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
}

// checkHistory fails when anything published at ref was dropped or changed:
// an artifact, a release, a whole module or namespace, a seal. An index that
// differs at all needs a higher serial, or doze refuses it wherever it saw the
// one at ref: an index put back from git's history is caught here. Every index that
// existed at ref is checked, so deleting a directory is caught too. A module
// that did not exist at ref is new, and fine. A ref that can't be resolved is
// an error: a missing base must never switch the check off. withdrawn.yaml
// excuses exactly the versions it lists, and nothing else: a module may go as
// a whole only when every version it had is withdrawn.
function checkHistory(ref) {
	const git = (args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
	try {
		git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
	} catch {
		fail(`--against=${ref}: no such commit here (a shallow checkout needs fetch-depth: 0)`);
		return;
	}
	const published = git(['ls-tree', '-r', '--name-only', ref, '--', root])
		.split('\n')
		.filter((p) => p.endsWith('/index.yaml'));
	for (const path of published) {
		const name = path.slice(root.length + 1, -'/index.yaml'.length);
		const gone = withdrawn.byModule.get(name) ?? new Set();
		const was = git(['show', `${ref}:${path}`]);
		const before = parseYaml(was);
		if (!existsSync(path)) {
			const kept = Object.keys(before?.releases ?? {}).filter((v) => !gone.has(v));
			if (kept.length) fail(`${name}: was published at ${ref} and its index is gone (${kept.join(', ')} not withdrawn in withdrawn.yaml)`);
			continue;
		}
		const is = readFileSync(path, 'utf8');
		const after = parseYaml(is);
		if (isSealed(was) && !isSealed(is)) fail(`${name}: its index had a seal and has none now`);
		else if (was !== is && serialOf(before) && serialOf(after) <= serialOf(before)) {
			fail(`${name}: its index changed, and its serial went from ${serialOf(before)} to ${serialOf(after)}: doze refuses that. docs/releasing.md says how to go back to an older index`);
		}
		const [stableWas, stableIs] = [before?.channels?.stable, after?.channels?.stable];
		if (stableWas && !gone.has(stableWas) && older(stableIs ?? '0', stableWas)) fail(`${name}: stable went from ${stableWas} back to ${stableIs ?? 'none'}, and ${stableWas} is not withdrawn in withdrawn.yaml`);
		const { carried, changed } = history(before, after);
		for (const c of carried) if (!gone.has(c.version)) fail(`${name}: ${c.version} ${c.triple} was published and is gone`);
		for (const c of changed) fail(`${name}: ${c}`);
	}
}
