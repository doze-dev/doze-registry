// Runs scripts/publish.mjs and scripts/validate.mjs as the workflow does, in a folder of its own with a throwaway key
// and a release on disk: what gets a seal and a serial, and what is refused.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateKeypair, parseYaml, privateKeyObject, publicKeyObject, sha256Hex, toYaml, verifyIndex } from './lib.mjs';
import { nextSerial, seal, unseal } from './seal.mjs';

const root = mkdtempSync(join(tmpdir(), 'doze-registry-publish-'));
process.on('exit', () => rmSync(root, { recursive: true, force: true }));
const { publicKey, privateKey } = generateKeypair();
const pub = publicKeyObject(publicKey);
let failed = 0;
const check = (name, ok) => { console.log(`${ok ? '✓' : '✗'} ${name}`); if (!ok) failed++; };

const script = (name) => fileURLToPath(new URL(name, import.meta.url));
/** Runs a script in the folder: null when it passed, what it said when it did not. */
const run = (name, ...args) => {
	try {
		execFileSync(process.execPath, [script(name), ...args], { cwd: root, env: { ...process.env, DOZE_SIGNING_KEY: privateKey }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
		return null;
	} catch (e) {
		return `${e.stdout}${e.stderr}`;
	}
};
const git = (...args) => execFileSync('git', ['-c', 'user.name=check', '-c', 'user.email=check@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8' });
const commit = () => { git('add', '-A'); git('commit', '-qm', 'as published', '--allow-empty'); };

const at = join(root, 'registry/doze/example/index.yaml');
const read = () => readFileSync(at, 'utf8');
const write = (text) => writeFileSync(at, text);
const release = (versions, more = {}) => {
	const releases = Object.fromEntries(Object.entries(versions).map(([v, doze]) => [v, { protocol: 2, artifacts: { 'aarch64-apple-darwin': { url: `example-${v}.tar.gz`, sha256: sha256Hex(Buffer.from(v)) } }, doze }]));
	writeFileSync(join(root, 'release/index.yaml'), toYaml({ schema: 1, module: 'example', namespace: 'doze', releases, channels: { stable: Object.keys(versions).at(-1) }, ...more }));
};
const publish = (...more) => run('publish.mjs', 'doze/example', '--release-base', `file://${root}/release`, '--artifact-base', 'https://example.invalid', ...more);
const validate = () => run('validate.mjs', '--against=HEAD');

mkdirSync(join(root, 'release'));
mkdirSync(join(root, 'registry/doze'), { recursive: true });
writeFileSync(join(root, 'registry/doze/keys.json'), JSON.stringify({ namespace: 'doze', key: publicKey }));
git('init', '-q');
commit();

// A release that names a serial and a seal of its own: they are not taken.
release({ '0.1.0': '0.3.0' }, { serial: 99999999999999, seal: 'x' });
check('a new module is published', publish() === null);
const first = read();
const one = parseYaml(first);
check('its index has a seal over the whole file', unseal(pub, first) !== null);
check('and the older signature, for the dozes that ask for that', verifyIndex(pub, one));
check('its serial is the time', Math.abs(one.serial - nextSerial(0)) < 1_000_000);
check('it is valid', validate() === null);
commit();

check('publishing the same again changes nothing', publish() === null && read() === first);
check('--new-serial gives it a higher serial', publish('--new-serial') === null && parseYaml(read()).serial > one.serial && validate() === null);
write(first);

release({ '0.1.0': '0.3.0', '0.2.0': '0.4.0' });
check('a new version has a higher serial', publish() === null && parseYaml(read()).serial > one.serial && validate() === null);
const second = read();
commit();

const refusedAt = (text, why) => { write(text); const said = validate(); write(second); return Boolean(said?.includes(why)); };
check('an index put back is refused', refusedAt(first, 'its serial went from'));
check('a changed `doze` is refused', refusedAt(second.replace('doze: 0.4.0', 'doze: 0.3.0'), 'changed after it was sealed'));
check('a changed serial is refused', refusedAt(second.replace(/^serial: 2/m, 'serial: 3'), 'changed after it was sealed'));
check('a seal taken away is refused', refusedAt(second.replace(/^seal: .*\n/m, ''), 'has none now'));
check('a line after the seal is refused', refusedAt(`${second}channels:\n`, 'has none now') || refusedAt(`${second}more: 1\n`, 'has none now'));
const { serial, ...rest } = parseYaml(unseal(pub, second));
check('a sealed index without a serial is refused', refusedAt(seal(privateKeyObject(privateKey), toYaml(rest)), 'is not a whole number'));

release({ '0.1.0': '0.3.0', '0.2.0': '0.5.0' });
check('a published version cannot change its `doze`', Boolean(publish()?.includes('doze was "0.4.0", now "0.5.0"')) && read() === second);
release({ '0.1.0': '0.3.0', '0.2.0': '0.4.0', '0.3.0': '0.4.0' });
const good = readFileSync(join(root, 'release/index.yaml'), 'utf8');
const last = sha256Hex(Buffer.from('0.3.0'));
for (const bad of [`doze index ${last}`, last.slice(1), '']) {
	writeFileSync(join(root, 'release/index.yaml'), good.replace(last, `"${bad}"`));
	check(`"${bad.slice(0, 16)}…" is not signed as a checksum`, Boolean(publish()?.includes('has no sha256')) && read() === second);
}
if (failed) process.exit(1);
