// Verifies our Web Crypto AES emulation against captured on-air bytes in 8none1/idealLED att_protocol.md
import { webcrypto } from 'node:crypto';
import fs from 'node:fs';
if (!globalThis.crypto) globalThis.crypto = webcrypto;
eval(fs.readFileSync(new URL('./docs/protocol.js', import.meta.url), 'utf8'));
const P = globalThis.IdealProtocol;
const hex = (u) => Buffer.from(u).toString('hex');
const cases = [
  ['TYPE2 ON',  P.Cmd.power(true,'TYPE2')[0].b,  '84dd5042374150897ac82f39110968a8'],
  ['TYPE2 OFF', P.Cmd.power(false,'TYPE2')[0].b, '79d1dba40919c246a8580ae7d11b7884'],
  ['RED',   P.Cmd.color(255,0,0,100,'TYPE2')[0].b, '2dec317e7181ccb079fc665ae43fa9dd'],
  ['GREEN', P.Cmd.color(0,255,0,100,'TYPE2')[0].b, '7a3948dadea3c9e8b2c37c3c4b82894d'],
  ['BLUE',  P.Cmd.color(0,0,255,100,'TYPE2')[0].b, '6bc5c60c25f6ee2749e01b143b5a8cf9'],
];
let fail = 0;
for (const [n, plain, want] of cases) {
  const got = hex(await P.encryptBlock(plain));
  const ok = got === want; if (!ok) fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${n.padEnd(9)} plain=${hex(plain)} enc=${got}${ok ? '' : ' want ' + want}`);
}
// Cross-check against Node's native AES-128-ECB
const c = webcrypto; const { createCipheriv } = await import('node:crypto');
const e = P.Cmd.effect(3,{speed:80,brightness:50,palette:[[255,0,0],[0,255,0]]},'TYPE2');
const ci = createCipheriv('aes-128-ecb', Buffer.from(P.KEY), null); ci.setAutoPadding(false);
const native = hex(ci.update(e[0].b)); const mine = hex(await P.encryptBlock(e[0].b));
console.log(`${native===mine?'PASS':'FAIL'} MULT effect native-ecb=${native} webcrypto=${mine}`); if (native!==mine) fail++;
console.log('MULT plain', hex(e[0].b), 'palette', hex(e[1].b));
process.exit(fail ? 1 : 0);
