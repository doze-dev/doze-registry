// conformance-check — verifies the JS signing scheme in lib.mjs and seal.mjs against the
// checked-in fixture shared with doze, so that the two cannot drift apart on the
// ed25519 / lowercase-hex-SHA256 / schema-1 canonical-payload format, or on the seal.
//
//   bun run test:conformance     (or: bun scripts/conformance-check.mjs)
//
// The fixture's byte-identical twin is crates/doze-cli/tests/fixtures/conformance.json
// in doze-dev/doze, read by crates/doze-cli/tests/registry.rs. If either test
// fails after a signing-scheme change, the two implementations have drifted —
// fix the code, don't regenerate the fixture to paper over it.
//
// Checks, per side of the scheme:
//   1. verify   — the fixture index + artifact sigs verify with lib.mjs against
//                 the fixture's raw-32-byte public key.
//   2. re-sign  — signing the same payloads with the fixture's throwaway
//                 private key reproduces the checked-in signatures byte-for-byte
//                 (ed25519 is deterministic), pinning the canonical payload.
//   3. tamper   — mutating signed metadata must break verification.
//   4. the seal — the same three for the sealed text, any byte of it, and what it reads as.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { publicKeyObject, privateKeyObject, sign, verify, signIndex, verifyIndex, eachArtifact, parseYaml } from './lib.mjs';
import { seal, unseal } from './seal.mjs';

const fixturePath = fileURLToPath(new URL('./testdata/conformance/fixture.json', import.meta.url));
const fixture = JSON.parse(readFileSync(fixturePath, 'utf8'));
const idx = fixture.index;
const pub = publicKeyObject(fixture.publicKey);
const priv = privateKeyObject(fixture.privateKeyPkcs8);

let failed = 0;
const check = (name, ok) => {
	console.log(`${ok ? '✓' : '✗'} ${name}`);
	if (!ok) failed++;
};

// 1. Verify the fixture with the lib.mjs verification path.
check('index signature verifies', verifyIndex(pub, idx));
let artifacts = 0;
for (const { version, triple, art } of eachArtifact(idx)) {
	artifacts++;
	check(`artifact sig verifies (${version} ${triple})`, verify(pub, String(art.sha256).toLowerCase(), art.sig));
}
check('fixture has at least one artifact', artifacts > 0);

// 2. Re-sign with the fixture's test key: ed25519 is deterministic, so the
//    signatures must reproduce exactly — any canonical-payload drift shows here.
check('re-signed index signature is byte-identical', signIndex(priv, { ...idx }) === idx.signature);
for (const { version, triple, art } of eachArtifact(idx)) {
	check(`re-signed artifact sig is byte-identical (${version} ${triple})`, sign(priv, art.sha256) === art.sig);
}

// 3. Tampered metadata must fail verification (the signature covers channels).
const tampered = structuredClone(idx);
tampered.channels.stable = '9.9.9';
check('tampered channels fail verification', !verifyIndex(pub, tampered));

// 4. The seal: over the bytes, so every byte counts, the line endings and those of a field nobody knows included.
const { text, reads } = fixture.sealed;
const body = unseal(pub, text);
check('the seal verifies', body !== null);
check('re-sealing gives the same bytes', body !== null && seal(priv, body) === text);
const doc = parseYaml(text);
const releases = Object.fromEntries(Object.entries(doc.releases).map(([v, r]) => [v, { engines: [], ...r }]));
check('it reads as the fixture says', isDeepStrictEqual({ module: doc.module, namespace: doc.namespace, serial: doc.serial, channels: doc.channels, releases }, reads));
check('it carries the older signature too', verifyIndex(pub, doc));
const bytes = Buffer.from(text);
const flipped = bytes.findIndex((_, i) => { const b = Buffer.from(bytes); b[i] ^= 1; return unseal(pub, b) !== null; });
check(`a change of any of its ${bytes.length} bytes fails`, flipped === -1);
for (const [what, changed] of Object.entries({
	'a changed `doze`': text.replace('doze: 0.3.0', 'doze: 9.9.9'),
	'a changed serial': text.replace('serial: 2', 'serial: 3'),
	'a line after the seal': `${text}serial: 1\n`,
	'Windows line endings': text.replaceAll('\n', '\r\n'),
	'a missing seal': body ?? '',
	'a missing last line ending': text.trimEnd(),
})) check(`${what} fails`, unseal(pub, changed) === null);

if (failed) {
	console.error(`✗ conformance: ${failed} check(s) failed — this repository and doze may sign and check differently`);
	process.exit(1);
}
console.log('✓ conformance: JS signing scheme matches the checked-in fixture');
