// seal — the last line of an index.yaml: a signature over every byte before it.
//
//   …
//   signature: <the older signature, over chosen fields (lib.mjs signIndex)>
//   serial: 20261226143005
//   seal: <base64 ed25519>
//
// It is over the file's bytes and not over fields put together again. So there is no second form of the index that two
// languages have to agree on, and a field added later is covered too, also for a doze that does not know it. The other
// side of it: one changed byte breaks it, a line ending included.
//
// doze's reader is crates/doze-fetch/src/registry/seal.rs. The two are held to the same fixture (conformance-check.mjs).
import { sign, verify, verifyIndex, parseYaml, sha256Hex } from './lib.mjs';

// What is signed starts with these words. An artifact's signature is over a bare SHA-256 that a module's release states,
// so without them a release could state the SHA-256 of an index of its own making and get it signed.
const WORDS = 'doze index ';
const LINE = Buffer.from('seal: ');

const message = (body) => WORDS + sha256Hex(body);

/** `text`, whole lines of YAML, with its seal as the last line. */
export function seal(privKeyObj, text) {
	if (!text.endsWith('\n') || /^seal:/m.test(text)) throw new Error('only whole lines without a seal can be sealed');
	return `${text}${LINE}${sign(privKeyObj, message(Buffer.from(text)))}\n`;
}

/** Whether the last line of `file` (bytes, or text) is a seal, good or not. */
export const isSealed = (file) => split(file) !== null;

/** The text that the seal of `file` is over, or null when it has none or not one of this key. */
export function unseal(pubKeyObj, file) {
	const parts = split(file);
	return parts && verify(pubKeyObj, message(parts.body), parts.sig) ? parts.body.toString('utf8') : null;
}

/**
 * Whether `file` is an index as we signed it: by its seal, or by its older signature when it is from before the seal.
 * One that says it was sealed, and has no seal, is not.
 */
export function ours(pubKeyObj, file) {
	if (isSealed(file)) return unseal(pubKeyObj, file) !== null;
	const idx = parseYaml(Buffer.from(file).toString('utf8'));
	return idx?.seal === undefined && idx?.serial === undefined && verifyIndex(pubKeyObj, idx);
}

function split(file) {
	const bytes = Buffer.from(file);
	const at = bytes.lastIndexOf('\n', bytes.length - 2) + 1;
	const last = bytes.subarray(at);
	if (at === 0 || !last.subarray(0, LINE.length).equals(LINE)) return null;
	// Exactly what doze takes: 64 bytes as base64 with its padding, then the end of the line.
	const sig = /^([A-Za-z0-9+/]{86}==)\n$/.exec(last.subarray(LINE.length).toString('latin1'))?.[1];
	return sig ? { body: bytes.subarray(0, at), sig } : null;
}

const serialAt = (ms) => Number(new Date(ms).toISOString().replace(/\D/g, '').slice(0, 14));

/** The time a serial says, in milliseconds, or null when it is no time: 20269999999999 is not. doze ignores those. */
export function serialTime(serial) {
	const [, y, mo, d, h, mi, s] = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)$/.exec(String(serial)) ?? [];
	const ms = Date.UTC(y, mo - 1, d, h, mi, s);
	return y >= 2000 && serialAt(ms) === serial ? ms : null;
}

/**
 * The serial of an index that replaces one with serial `prev` (0 when there was none): the time in UTC, as
 * YYYYMMDDhhmmss. A time and not a count, so it is above every earlier one even when the file it replaces was put back,
 * or lost.
 */
export const nextSerial = (prev, now = new Date()) => serialAt(Math.max(now.getTime(), (serialTime(prev) ?? 0) + 1000));

/** The serial of a parsed index, 0 when it has none. */
export const serialOf = (idx) => (serialTime(idx?.serial) === null ? 0 : idx.serial);
