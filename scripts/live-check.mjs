// live-check — whether dist/ is older than what is online: deploy.yml asks before it sends dist/.
//
//   node scripts/live-check.mjs [origin]     (https://registry.doze-dev.com)
//
// Every doze that saw the newer index would refuse the older one. A host that does not answer is no reason to stop: a
// deploy may be what brings it back.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadKeys, older, parseYaml, publicKeyObject } from './lib.mjs';
import { FILE as LATEST, problems } from './latest.mjs';
import { serialOf, unseal } from './seal.mjs';

/** { older: what is online and newer than `dist`, unknown: what could not be asked }, a sentence each. */
export async function behind(dist, origin) {
	const out = { older: [], unknown: [] };
	const online = async (path) => {
		try {
			// The query keeps a copy in a cache on the way from answering.
			const res = await fetch(`${origin}/${path}?${Date.now()}`, { redirect: 'manual', signal: AbortSignal.timeout(20_000) });
			if (res.ok) return Buffer.from(await res.arrayBuffer());
			if (res.status !== 404 && res.status !== 301) out.unknown.push(`${path}: HTTP ${res.status}`);
		} catch (e) {
			out.unknown.push(`${path}: ${e.message}`);
		}
		return null;
	};
	const dirs = (p) => readdirSync(p, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
	for (const ns of dirs(dist)) {
		const pub = publicKeyObject(loadKeys(join(dist, ns, 'keys.json')).key);
		for (const name of dirs(join(dist, ns))) {
			const path = `${ns}/${name}/index.yaml`;
			if (!existsSync(join(dist, path))) continue;
			const text = await online(path);
			const [there, here] = [text && unseal(pub, text), readFileSync(join(dist, path), 'utf8')].map((t) => (t ? serialOf(parseYaml(t)) : 0));
			if (there > here) out.older.push(`${ns}/${name}: serial ${there} is online, and this one has ${here || 'none'}`);
		}
	}
	const keys = join(dist, 'doze/keys.json');
	const text = existsSync(keys) && (await online(LATEST));
	const there = text && parseLatest(text);
	if (there && !problems(there, publicKeyObject(loadKeys(keys).key)).length) {
		const here = existsSync(join(dist, LATEST)) ? parseYaml(readFileSync(join(dist, LATEST), 'utf8')).version : null;
		if (!here || older(here, there.version)) out.older.push(`${LATEST}: doze ${there.version} is announced online, and this one says ${here ?? 'nothing'}`);
	}
	return out;
}

function parseLatest(text) {
	try {
		return parseYaml(text.toString('utf8'));
	} catch {
		return null;
	}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const { older, unknown } = await behind('dist', process.argv[2] ?? 'https://registry.doze-dev.com');
	for (const u of unknown) console.log(`! not compared with what is online: ${u}`);
	for (const o of older) console.error(`✗ ${o}`);
	if (older.length) {
		console.error('doze refuses an older index than it has seen; docs/releasing.md says how to go back to one');
		process.exit(1);
	}
	console.log('✓ nothing online is newer');
}
