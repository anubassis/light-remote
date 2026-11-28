// Cross-checks curtain.js against the SmartDawn app's own code (protobufjs + p2p.proto, verbatim restore encoder, Java fragmenting).
const assert = require('assert');
require('./docs/curtain.js');
const P = globalThis.CurtainProtocol;
const protobuf = require('/tmp/pbjs/node_modules/protobufjs');
const { appRestore, appHeader } = require('./ref/smartdawn/app_restore_excerpt.js');
const root = protobuf.loadSync(__dirname + '/ref/smartdawn/p2p.proto');
const hex = (b) => Buffer.from(b).toString('hex');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };
const enc = (type, o) => root.lookupType(type).encode(root.lookupType(type).create(o)).finish();
const dec = (type, b) => root.lookupType(type).toObject(root.lookupType(type).decode(b), { defaults: false });
// headers
for (const [sn, mt] of [[1, 205], [300, 2628], [65000, 2904]]) ok(hex(P.header(sn, mt)) === hex(appHeader(sn, mt)), 'header ' + mt);
// SimpleMessage
for (const o of [{ i1: 128 }, { i1: 1, i2: 1 }, { i1: -1, i2: -1 }, { i1: 255 }, { s1: 'pw12' }]) {
  const mine = P.Msg.simple(o), theirs = enc('SimpleMessage', o);
  ok(JSON.stringify(dec('SimpleMessage', mine)) === JSON.stringify(dec('SimpleMessage', theirs)), 'simple ' + JSON.stringify(o));
}
ok(hex(P.Msg.simple({ i1: 128 })) === hex(enc('SimpleMessage', { i1: 128 })), 'simple bytes');
ok(hex(P.Msg.simple({ i1: -1, i2: -1 })) === hex(enc('SimpleMessage', { i1: -1, i2: -1 })), 'negative varint bytes');
// SetColorModeExt as the app sends it
const appColor = { mode: 1, colors: [0xff0000], twinkle: 0, brightness: 1, duration: 0 };
ok(hex(P.Msg.colorExt({ mode: 1, colors: [0xff0000], duration: 0 })) === hex(enc('SetColorModeExt', appColor)), 'colorExt bytes == app');
const multi = dec('SetColorModeExt', P.Msg.colorExt({ mode: 3, colors: [0xff0000, 0x00ff00], duration: 800 }));
ok(multi.mode === 3 && multi.colors.join() === [0xff0000, 0x00ff00].join() && multi.duration === 800, 'colorExt multi decodes');
// ScrollTextUpdate3
const bm = P.packBitmap([1, 0, 0, 1, 1, 1], 3, 2);
const st = dec('ScrollTextUpdate3', P.Msg.scrollText3({ text: 'GO', width: 3, height: 2, duration: 3600, speed: 2, direction: 1, color: [0x69be28], bgcolor: [0x002244], bitmap: bm }));
ok(st.text === 'GO' && st.width === 3 && st.height === 2 && st.duration === 3600 && st.speed === 2 && st.direction === 1 && st.color[0] === 0x69be28 && st.bgcolor[0] === 0x002244 && hex(st.bitmap) === hex(bm), 'scrollText3 decodes');
// bitmap layout: column-major, MSB top. col0 = rows(1,1)->0xC0 ; col1=(0,1)->0x40 ; col2=(0,1)->0x40
ok(hex(bm) === 'c04040', 'bitmap layout');
// DeviceInfoNotify / EffectList parsing against protobufjs-encoded messages
const di = P.parseDeviceInfo(enc('DeviceInfoNotify', { width: 30, height: 30, powerstate: 1, brightness: 200, name: 'DN1234', devid: 'DN1234', fv: '1.0.3', security: 0, rawlednum: 900 }));
ok(di.width === 30 && di.height === 30 && di.power === 1 && di.brightness === 200 && di.name === 'DN1234' && di.leds === 900, 'device info');
const el = P.parseEffectList(enc('EffectList', { effects: [{ id: 1, type: 3, slot: 0, cid: 1001, title: 'Snow' }, { id: 2, type: 1, slot: 2, cid: 1002, title: 'Flag' }] }));
ok(el.length === 2 && el[0].cid === 1001 && el[1].slot === 2 && el[1].title === 'Flag', 'effect list');
// fragmenting == BleUtils5.sendDdpData (MTU 20 -> 16-byte chunks)
function javaFrag(b, pn, MTU) { const out = [], i = MTU - 4, i2 = Math.floor(b.length / i), i3 = b.length % i, i4 = i3 > 0 ? i2 + 1 : i2;
  for (let i5 = 0; i5 < i2; i5++) { const a = new Uint8Array(MTU); a[0] = pn; a[1] = i4; a[2] = i4 - i5 - 1; a.set(b.subarray(i5 * i, i5 * i + i), 4); out.push(a); }
  if (i3 > 0) { const a = new Uint8Array(i3 + 4); a[0] = pn; a[1] = i4; a.set(b.subarray(i2 * i), 4); out.push(a); } return out; }
for (const len of [20, 24, 32, 33, 47, 200, 517]) { const b = Uint8Array.from({ length: len }, (_, k) => k * 7 & 255);
  for (const MTU of [20, 184]) ok(JSON.stringify(P.fragment(b, 9, MTU - 4, 0).map(hex)) === JSON.stringify(javaFrag(b, 9, MTU).map(hex)), `fragment len ${len} mtu ${MTU}`); }
// reassembly
const R = new P.Reassembler(); const big = Uint8Array.from({ length: 70 }, (_, k) => k); let got = null;
P.fragment(big, 3, 16, 0).forEach(f => { got = R.add(f) || got; }); ok(got && hex(got) === hex(big), 'reassemble');
// per-pixel frame == app restore encoder (random frames, <=16 colors)
function rnd(seed) { return () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff; }
const sizes = [[30, 30], [20, 27], [40, 26], [52, 20]];
for (let s = 0; s < 60; s++) {
  const r = rnd(s + 1), [W, H] = sizes[s % sizes.length], ncol = 1 + Math.floor(r() * 16), pal = Array.from({ length: ncol }, () => [r() * 256 | 0, r() * 256 | 0, r() * 256 | 0]);
  const runny = s % 3; const px = []; let c = pal[0];
  for (let i = 0; i < W * H; i++) { if (r() < (runny ? 0.03 : 0.5)) c = pal[r() * ncol | 0]; px.push(c); }
  // app iterates columns for RLE but palette in row-major; build the RGBA image
  const rgba = new Uint8Array(W * H * 4); px.forEach((p, i) => { rgba.set(p, i * 4); rgba[i * 4 + 3] = 255; });
  const app = appRestore(rgba, W, H).map(hex), mine = P.encodeFrame(px, W, H).map(hex);
  const has127 = (() => { let run = 0, last = null; for (let x = 0; x < W; x++) for (let y = 0; y < H; y++) { const k = px[y * W + x].join(); if (k === last) run++; else { if (run >= 127 && run % 127 === 0) return true; run = 1; last = k; } } return run >= 127 && run % 127 === 0; })();
  if (!has127) ok(JSON.stringify(app) === JSON.stringify(mine), 'frame bytes == app, seed ' + s);
}
// solid frame (one long run) decodes to the right pixel count
function decodeFrame(chunks) { let total = 0; for (const c of chunks) { const nc = c[2]; let i = 3 + nc * 3; while (i < c.length) { const b = c[i++]; let cnt = b & 15; if (!cnt) { while (true) { const x = c[i++]; if (x === 255) cnt += 127; else { cnt += x; break; } if (i >= c.length) break; } } total += cnt; } } return total; }
for (const [W, H] of [[30, 30], [40, 26], [127, 1], [127, 2]]) ok(decodeFrame(P.encodeFrame(Array(W * H).fill([0, 34, 68]), W, H)) === W * H, `solid ${W}x${H}`);
// quantize keeps <=16 colors
const rb = P.encodeFrame(Array.from({ length: 900 }, (_, i) => [i % 256, (i * 3) % 256, (i * 7) % 256]), 30, 30); ok(rb.every(c => c[2] <= 16), '<=16 colors');
ok(P.isCurtainName('DN0A1B2C') && P.isCurtainName('DN1234') && !P.isCurtainName('IDL-1234') && !P.isCurtainName('DN1'), 'name filter');
console.log('curtain vectors OK:', n, 'checks');
