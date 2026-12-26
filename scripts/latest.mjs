// latest — the newest doze, as `doze` looks it up once a day: `latest.yaml`, signed with the doze namespace's key.
//
//   DOZE_SIGNING_KEY="$(cat doze.secret.key)" node scripts/latest.mjs <version> --news "…" [--news "…"] [--security]
//
// The version must be a published release of doze-dev/doze (vX.Y.Z, not a draft) and not older than the one named now, so
// nobody is ever told of a doze they cannot get. The file's one reader is doze's crates/doze-fetch/src/registry/latest.rs,
// which shows at most two lines of news.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { sign, verify, sha256Hex, parseYaml, toYaml, privateKeyObject, publicFromPrivate, publicKeyObject, loadKeys, assertSigningRuntime, older } from './lib.mjs';

export const FILE = 'latest.yaml';
const KEYS = 'registry/doze/keys.json';
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

// What is signed starts with these words, as an index's seal does with its own (seal.mjs): an artifact's signature is
// over a bare SHA-256 that a module's release states, and must never pass for this file's.
const WORDS = 'doze latest ';
const message = (latest) => WORDS + sha256Hex(Buffer.from(payload(latest)));

/** What the file says, as it is hashed: keys sorted, no spaces, as doze makes it. */
export const payload = ({ version, news, security }) => JSON.stringify({ news, security, version });

/** What is wrong with a parsed file, one sentence each; empty when doze would believe it. */
export function problems(doc, pub) {
	const out = [];
	if (doc?.schema !== 1) out.push('schema is not 1');
	if (typeof doc?.version !== 'string' || !VERSION.test(doc.version)) out.push(`version "${doc?.version}" is not X.Y.Z`);
	const news = doc?.news;
	if (!Array.isArray(news) || news.length < 1 || news.length > 2 || news.some((l) => typeof l !== 'string' || !l.trim() || /[\r\n]/.test(l) || l.length > 100)) {
		out.push('news is not one or two lines of at most 100 characters');
	}
	if (typeof doc?.security !== 'boolean') out.push('security is not true or false');
	if (!out.length && !verify(pub, message(doc), doc.signature)) out.push('its signature is not one of the doze key');
	return out;
}

/** The signed file for `latest`. */
export function make(latest, secret) {
	const { version, news, security } = latest;
	const signature = sign(privateKeyObject(secret), message(latest));
	return { schema: 1, version, news, security, signature };
}

async function main() {
	assertSigningRuntime();
	const stop = (why) => { console.error(`✗ ${why}`); process.exit(1); };
	const [version, ...rest] = process.argv.slice(2);
	const news = [];
	let security = false;
	for (let i = 0; i < rest.length; i++) {
		if (rest[i] === '--news' && rest[i + 1] !== undefined) news.push(rest[++i]);
		else if (rest[i] === '--security') security = true;
		else stop(`unknown argument ${rest[i]}`);
	}
	if (!version) stop('usage: node scripts/latest.mjs <version> --news "…" [--news "…"] [--security]');
	const secret = process.env.DOZE_SIGNING_KEY;
	if (!secret) stop('set DOZE_SIGNING_KEY to the doze namespace secret');
	const key = loadKeys(KEYS).key;
	if (publicFromPrivate(secret) !== key) stop(`DOZE_SIGNING_KEY does not match ${KEYS}`);
	const doc = make({ version, news, security }, secret);
	const bad = problems(doc, publicKeyObject(key));
	if (bad.length) stop(bad.join('; '));
	const now = existsSync(FILE) ? parseYaml(readFileSync(FILE, 'utf8')).version : null;
	if (now && older(version, now)) stop(`${version} is older than ${now}, which people were told of`);
	const at = `https://api.github.com/repos/doze-dev/doze/releases/tags/v${version}`;
	const token = process.env.GH_TOKEN;
	const res = await fetch(at, { headers: { 'User-Agent': 'doze-registry', Accept: 'application/vnd.github+json', ...(token && { Authorization: `Bearer ${token}` }) } });
	if (!res.ok) stop(`v${version} is not a published release of doze-dev/doze (HTTP ${res.status})`);
	const release = await res.json();
	if (release.draft || !release.assets?.length) stop(`v${version} is a draft or has no files yet`);
	writeFileSync(FILE, toYaml(doc));
	console.log(`✓ ${FILE}: doze ${version}${security ? ', a security release' : ''}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
