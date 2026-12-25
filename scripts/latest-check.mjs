// Checks scripts/latest.mjs with the fixture's throwaway key: what doze would believe, and what it would refuse.
import { readFileSync } from 'node:fs';
import { publicKeyObject, parseYaml, toYaml } from './lib.mjs';
import { make, older, payload, problems } from './latest.mjs';

const { publicKey, privateKeyPkcs8 } = JSON.parse(readFileSync(new URL('./testdata/conformance/fixture.json', import.meta.url), 'utf8'));
const pub = publicKeyObject(publicKey);
let failed = 0;
const check = (name, ok) => { console.log(`${ok ? '✓' : '✗'} ${name}`); if (!ok) failed++; };

const good = parseYaml(toYaml(make({ version: '0.3.0', news: ['Names are on: http://web.shop.doze', 'Containers — shared “as is”'], security: false }, privateKeyPkcs8)));
const refused = (change) => problems({ ...good, ...change }, pub).length > 0;
check('the signed bytes are the ones doze documents', payload({ version: '0.3.0', news: ['a'], security: false }) === '{"news":["a"],"security":false,"version":"0.3.0"}');
check('a signed file is believed after a round through YAML', problems(good, pub).length === 0);
check('another version is refused', refused({ version: '0.4.0' }));
check('other news are refused', refused({ news: ['x'] }));
check('a security flag added later is refused', refused({ security: true }));
check('no signature is refused', refused({ signature: undefined }));
check('a version that is not X.Y.Z is refused', refused({ version: '0.3' }) && refused({ version: '0.3.0-beta' }));
check('no news, three lines, an empty and a long one are refused', [[], ['a', 'b', 'c'], [' '], ['x'.repeat(101)]].every((news) => refused({ news })));
check('older compares numbers, not letters', older('0.9.0', '0.10.0') && !older('0.10.0', '0.9.0') && !older('0.3.0', '0.3.0'));
if (failed) process.exit(1);
