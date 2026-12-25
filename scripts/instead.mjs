// instead — the pages of modules that are gone as a whole: what to run in their place.
//
// withdrawn.yaml's `instead` map says it, by module. The build writes one page a module at
// /<ns>/<name>/ and sends every other path of that module to it, so a person who follows an
// old link reads what to do, and a doze that asks for the module's index gets a page, which
// it takes as "not published" (never as an index).
import { existsSync, readFileSync } from 'node:fs';
import { loadWithdrawn, parseYaml } from './lib.mjs';

// loadInstead reads the `instead` map: { gone: [{ ns, name, add, note, example }], problems }.
// Every withdrawn module with no index any more needs an entry, and nothing else may have one.
export function loadInstead(path = 'withdrawn.yaml', root = 'registry') {
	const problems = [];
	const gone = [];
	const { byModule } = loadWithdrawn(path);
	const doc = existsSync(path) ? parseYaml(readFileSync(path, 'utf8')) : null;
	const instead = doc?.instead ?? {};
	for (const module of byModule.keys()) {
		if (!existsSync(`${root}/${module}/index.yaml`) && !instead[module]) problems.push(`${path}: ${module} is gone and has no \`instead\``);
	}
	for (const [module, i] of Object.entries(instead)) {
		if (!byModule.has(module)) problems.push(`${path}: instead ${module}: that module is not withdrawn`);
		else if (existsSync(`${root}/${module}/index.yaml`)) problems.push(`${path}: instead ${module}: that module is published`);
		else if (!i?.add || !i?.example) problems.push(`${path}: instead ${module} needs add and example`);
		else {
			const [ns, name] = module.split('/');
			gone.push({ ns, name, add: i.add, note: i.note ?? '', example: i.example });
		}
	}
	return { gone, problems };
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// page is one module's page: plain HTML, no script, readable without its styles.
export function page({ name, add, note, example }) {
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(name)}: run it as a container</title>
<style>
:root { color-scheme: light dark }
body { font: 16px/1.6 system-ui, sans-serif; max-width: 44rem; margin: 3rem auto; padding: 0 1rem }
pre { overflow-x: auto; padding: 1rem; border: 1px solid #8886; border-radius: 8px; font-size: 14px }
</style>
</head>
<body>
<h1>doze has no ${esc(name)} module any more</h1>
<p>Run ${esc(add)} as a container. In the folder of your doze.hcl, delete the <code>module ${esc(name)}</code> block and run:</p>
<pre>doze add ${esc(add)}</pre>
<p>It writes a block like this one:</p>
<pre>${esc(example.trimEnd())}</pre>
<p>Give the block the name the module had, and write <code>container.</code> where other blocks say <code>module.</code></p>
<p>The container starts empty: doze does not move the module's data into it.${note ? ` ${esc(note)}` : ''}</p>
</body>
</html>
`;
}
