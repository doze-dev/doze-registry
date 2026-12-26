// due — the modules that publish.yml's schedule signs now, one name a line; why, on stderr.
//
//   printf 'aws\nkafka\n' | node scripts/due.mjs
//
// It reads each module's release index from the repository that registry/doze/<name>/source names. A module with no
// release yet, or whose release does not answer, is not due: the next run looks again.
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { loadWithdrawn, parseYaml } from './lib.mjs';
import { isSealed } from './seal.mjs';

/**
 * Why a module has to be signed, or null. `file`: its index here, null for none; `release`: the parsed index of its
 * release, null for none; `withdrawn`: the versions of it that may not be published.
 */
export function due({ file, release, withdrawn }) {
	if (!release) return null;
	const here = file === null ? {} : (parseYaml(file)?.releases ?? {});
	const news = Object.keys(release.releases ?? {}).filter((v) => !withdrawn.has(v) && !here[v]);
	if (news.length) return `${news.join(', ')} is new`;
	if (file === null) return null;
	if (!isSealed(file)) return 'its index has no seal';
	const out = Object.keys(here).filter((v) => withdrawn.has(v));
	return out.length ? `${out.join(', ')} was withdrawn` : null;
}

async function main() {
	const { byModule } = loadWithdrawn();
	for (const name of new Set(readFileSync(0, 'utf8').split(/\s+/).filter(Boolean))) {
		const dir = `registry/doze/${name}`;
		const source = existsSync(`${dir}/source`) ? readFileSync(`${dir}/source`, 'utf8').trim() : 'doze-dev/doze-rs';
		let release = null;
		try {
			const res = await fetch(`https://github.com/${source}/releases/download/${name}/index.yaml`);
			if (res.ok) release = parseYaml(await res.text());
			else console.error(`${name}: ${source} has no release of it (HTTP ${res.status})`);
		} catch (e) {
			console.error(`${name}: the release at ${source} cannot be read: ${e.message}`);
		}
		const file = existsSync(`${dir}/index.yaml`) ? readFileSync(`${dir}/index.yaml`, 'utf8') : null;
		const why = due({ file, release, withdrawn: byModule.get(`doze/${name}`) ?? new Set() });
		if (why) {
			console.error(`${name}: ${why}`);
			console.log(name);
		}
	}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
