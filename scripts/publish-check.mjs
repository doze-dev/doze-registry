// Runs scripts/publish.mjs and scripts/validate.mjs as the workflow does, in a folder of its own with a throwaway key
// and a release on disk: what gets a seal and a serial, and what is refused.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateKeypair, parseYaml, privateKeyObject, publicKeyObject, sha256Hex, sign, signIndex, toYaml, verifyIndex } from './lib.mjs';
import { nextSerial, seal, serialOf, unseal } from './seal.mjs';
import { due } from './due.mjs';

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
const withdraw = (...versions) => writeFileSync(join(root, 'withdrawn.yaml'), toYaml({ withdrawn: [{ module: 'doze/example', date: '2026-12-26', reason: 'a check', versions }] }));
const key = privateKeyObject(privateKey);
/** `idx` signed and sealed as it is, by somebody with the key: what only this checker does. */
const made = (idx) => { const { seal: _, ...rest } = idx; return seal(key, toYaml({ ...rest, signature: signIndex(key, rest) })); };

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
const next = (prev, now) => nextSerial(prev, new Date(now));
check('a serial is always a time, also one second after another', next(0, '2026-12-26T14:30:05Z') === 20261226143005 && next(20261231235959, '2026-12-26T14:30:05Z') === 20270101000000);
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
check('a sealed index without a serial is refused', refusedAt(seal(privateKeyObject(privateKey), toYaml(rest)), 'is not a time'));

release({ '0.1.0': '0.3.0', '0.2.0': '0.5.0' });
check('a published version cannot change its `doze`', Boolean(publish()?.includes('doze was "0.4.0", now "0.5.0"')) && read() === second);
release({ '0.1.0': '0.3.0', '0.2.0': '0.4.0', '0.3.0': '0.4.0' });
const good = readFileSync(join(root, 'release/index.yaml'), 'utf8');
const last = sha256Hex(Buffer.from('0.3.0'));
for (const bad of [`doze index ${last}`, last.slice(1), '']) {
	writeFileSync(join(root, 'release/index.yaml'), good.replace(last, `"${bad}"`));
	check(`"${bad.slice(0, 16)}…" is not signed as a checksum`, Boolean(publish()?.includes('has no sha256')) && read() === second);
}
writeFileSync(join(root, 'release/index.yaml'), good);

// What validate holds, each by an index that is signed and sealed well.
const two = parseYaml(second);
check('the same serial with other bytes is refused', refusedAt(made({ ...two, channels: { ...two.channels, beta: '0.1.0' } }), 'its serial went from'));
check('a serial that is no time is refused', refusedAt(made({ ...two, serial: 20269999999999 }), 'is not a time'));
check('and one of the future, which would hold up every index after it', refusedAt(made({ ...two, serial: 20990101000000 }), 'is in the future'));
const odd = structuredClone(two);
Object.assign(odd.releases['0.2.0'].artifacts['aarch64-apple-darwin'], { sha256: 'zz', sig: sign(key, 'zz') });
check('a checksum that is none is refused', refusedAt(made({ ...odd, serial: two.serial + 1 }), 'sha256 is not a SHA-256'));
check('a seal that is not the last line is refused', refusedAt(`${second}more: 1\n`, 'the seal is not the last line'));
const throws = (f) => { try { f(); return false; } catch { return true; } };
check('text that has a seal line already is not sealed', throws(() => seal(key, 'a: 1\nseal: x\nb: 2\n')) && throws(() => seal(key, 'a: 1')));
const shared = { a: ['x'] };
check('an object used twice is written twice: doze reads no anchors', !/[&*]/.test(toYaml({ one: shared, two: shared })));
check('a stable that goes back is refused', refusedAt(made({ ...two, channels: { stable: '0.1.0' }, serial: two.serial + 1 }), 'stable went from 0.2.0 back to 0.1.0'));

// What publish takes over from the index before it.
release({ '0.1.0': '0.3.0' });
check('a release that lost its newest does not move stable back', Boolean(publish()?.includes('stable would go from 0.2.0 back to 0.1.0')) && read() === second);
write(second.replace('doze: 0.4.0', 'doze: 0.1.0'));
release({ '0.3.0': '0.4.0' });
check('nothing is carried over from an index that was changed', Boolean(publish()?.includes('was changed after it was signed')));
write(second.replace(/^serial: .*\nseal: .*\n/m, '').replace(two.releases['0.1.0'].artifacts['aarch64-apple-darwin'].sha256, sha256Hex(Buffer.from('other'))));
check('nor from one with no seal and a wrong signature', Boolean(publish()?.includes('was changed after it was signed')));
write(second.replace(/^seal: .*\n/m, ''));
check('nor from one that lost its seal', Boolean(publish()?.includes('was changed after it was signed')));
write(second.replace(/^serial: .*\nseal: .*\n/m, ''));
check('one from before the seal is taken by its signature', publish() === null && Object.keys(parseYaml(read()).releases).length === 3);
write(second);

// The older one is right: 0.3.0 was published and is taken back.
release({ '0.1.0': '0.3.0', '0.2.0': '0.4.0', '0.3.0': '0.4.0' });
check('0.3.0 is published', publish() === null && parseYaml(read()).channels.stable === '0.3.0');
const third = read();
commit();
const theirs = parseYaml(good);
const is = (idx, release, withdrawn = []) => due({ file: idx, release, withdrawn: new Set(withdrawn) });
write(second);
check('--new-serial seals the committed index as it is, whatever the release has', publish('--new-serial') === null && parseYaml(read()).channels.stable === '0.2.0' && !parseYaml(read()).releases['0.3.0'] && serialOf(parseYaml(read())) > two.serial && unseal(pub, read()) !== null);
write(third);
withdraw('0.3.0');
check('a pull request that withdraws a version is green while the index still has it', validate() === null);
check('the schedule sees that it has to go', is(third, theirs, ['0.3.0']) !== null);
check('publish takes it out, and stable is the highest that stays', publish() === null && !parseYaml(read()).releases['0.3.0'] && parseYaml(read()).channels.stable === '0.2.0' && validate() === null);
const without = read();
commit();
check('publishing again does not bring it back', publish() === null && read() === without);
check('nor does the schedule try', is(without, theirs, ['0.3.0']) === null);
check('an index that has it again is refused', (() => { write(made({ ...parseYaml(third), serial: serialOf(parseYaml(without)) + 1 })); const said = validate(); write(without); return Boolean(said?.includes('was withdrawn')); })());
release({ '0.1.0': '0.3.0', '0.2.0': '0.4.0', '0.3.0': '0.4.0', '0.4.0': '0.4.0' });
check('a higher version is published beside it', publish() === null && parseYaml(read()).channels.stable === '0.4.0' && !parseYaml(read()).releases['0.3.0'] && validate() === null);
check('the withdrawn one is not published when it is asked for', Boolean(publish('--expect', '0.3.0')?.includes('withdrawn')));
withdraw('0.1.0', '0.2.0', '0.3.0', '0.4.0');
check('a module of which nothing stays is not published', Boolean(publish()?.includes('withdrawn')) && existsSync(at));

// What the schedule signs.
check('the schedule signs a new version', is(second, theirs) !== null);
check('and a module that is new', is(null, theirs) !== null && is(null, theirs, ['0.1.0', '0.2.0', '0.3.0']) === null);
check('and every index that has no seal yet', is(third.replace(/^serial: .*\nseal: .*\n/m, ''), theirs) !== null);
check('and nothing when nothing is new, or there is no release', is(third, theirs) === null && is(second, null) === null);
if (failed) process.exit(1);
