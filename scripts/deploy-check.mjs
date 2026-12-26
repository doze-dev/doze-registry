// Checks what keeps an older registry from going online over a newer one: the order of the workflows, and live-check.mjs
// against a host on this machine.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKeypair, parseYaml, privateKeyObject, toYaml } from './lib.mjs';
import { make } from './latest.mjs';
import { behind } from './live-check.mjs';
import { seal } from './seal.mjs';

let failed = 0;
const check = (name, ok) => { console.log(`${ok ? '✓' : '✗'} ${name}`); if (!ok) failed++; };

const workflow = (name) => parseYaml(readFileSync(new URL(`../.github/workflows/${name}.yml`, import.meta.url), 'utf8'));
for (const name of ['deploy', 'publish']) {
	const { concurrency, jobs } = workflow(name);
	check(`one ${name} at a time, and none is stopped half-way`, Boolean(concurrency?.group) && concurrency['cancel-in-progress'] === false);
	check(`${name} takes main as it is when it runs`, jobs[name].steps.find((s) => s.uses?.startsWith('actions/checkout')).with?.ref === 'main');
}
const steps = workflow('deploy').jobs.deploy.steps;
const at = (what) => steps.findIndex((s) => JSON.stringify(s).includes(what));
check('deploy compares it with what is online before it sends it', at('live-check.mjs') > at('run build') && at('live-check.mjs') < at('wrangler-action'));

const dist = mkdtempSync(join(tmpdir(), 'doze-registry-deploy-'));
process.on('exit', () => rmSync(dist, { recursive: true, force: true }));
const { publicKey, privateKey } = generateKeypair();
const key = privateKeyObject(privateKey);
const index = (serial, by = key) => seal(by, toYaml({ module: 'example', serial }));
const latest = (version) => toYaml(make({ version, news: ['x'], security: false }, privateKey));
mkdirSync(join(dist, 'doze/example'), { recursive: true });
writeFileSync(join(dist, 'doze/keys.json'), JSON.stringify({ namespace: 'doze', key: publicKey }));
writeFileSync(join(dist, 'doze/example/index.yaml'), index(20261226000005));
writeFileSync(join(dist, 'latest.yaml'), latest('0.4.0'));

const online = {};
const host = createServer((req, res) => {
	const body = online[req.url.split('?')[0]];
	res.writeHead(body === undefined ? 404 : 200).end(body);
}).listen(0, '127.0.0.1');
await new Promise((r) => host.once('listening', r));
const origin = `http://127.0.0.1:${host.address().port}`;
const says = async (files) => { for (const k of Object.keys(online)) delete online[k]; Object.assign(online, files); return behind(dist, origin); };
const INDEX = '/doze/example/index.yaml';
check('nothing online yet is no reason to stop', (await says({})).older.length === 0);
check('the same and an older one online are fine', (await says({ [INDEX]: index(20261226000005) })).older.length === 0 && (await says({ [INDEX]: index(20261226000004) })).older.length === 0);
check('a newer index online stops the deploy', (await says({ [INDEX]: index(20261226000006) })).older[0]?.includes('20261226000006'));
check('one that is not sealed with our key does not', (await says({ [INDEX]: index(20261226000006, privateKeyObject(generateKeypair().privateKey)) })).older.length === 0);
check('a newer doze announced online stops it', (await says({ '/latest.yaml': latest('0.5.0') })).older[0]?.includes('0.5.0'));
rmSync(join(dist, 'latest.yaml'));
check('also when there is no latest.yaml here', (await says({ '/latest.yaml': latest('0.5.0') })).older.length === 1);
host.close();
const gone = await behind(dist, origin);
check('a host that does not answer is said, and does not stop it', gone.older.length === 0 && gone.unknown.length > 0);
if (failed) process.exit(1);
