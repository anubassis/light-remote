/*
 * iDeal LED (IDL-* / ISP-*) BLE protocol.
 * Source of truth: github.com/8none1/idealLED (custom_components/ideal_led/idealled.py, const.py,
 * idealled_controller.py, att_protocol.md). Cross-checked with mriamys/ideal-led (Apache-2.0) and
 * smarthomesven/homey-ideal-led.
 */
(function (g) {
  'use strict';
  const KEY = new Uint8Array([0x34,0x52,0x2A,0x5B,0x7A,0x6E,0x49,0x2C,0x08,0x09,0x0A,0x9D,0x8D,0x2A,0x23,0xF8]);
  const UUIDS = {
    SERVICE: '0000fff0-0000-1000-8000-00805f9b34fb',
    WRITE_CMD: 'd44bc439-abfd-45a2-b575-925416129600',   // AES-ECB encrypted 16-byte commands
    WRITE_DATA: 'd44bc439-abfd-45a2-b575-92541612960a',  // plain colour palette data
    NOTIFY: 'd44bc439-abfd-45a2-b575-925416129601',
    USER_DESC: '00002901-0000-1000-8000-00805f9b34fb'    // firmware string on some controllers
  };
  const TYPE1_MODELS = ['R002-15','R003-01','R004-01','R005-03'];
  const FW_OVERRIDE = { 'TR2503R004-01': 'TYPE2' };
  const MAX_EFFECT = 9; // app uses 0..9; >11 has bricked controllers, never send it

  let keyPromise = null;
  function subtle() { return (g.crypto && g.crypto.subtle) || null; }
  // AES-128-ECB of one 16-byte block == first block of AES-CBC with a zero IV.
  async function encryptBlock(block) {
    if (block.length !== 16) throw new Error('block must be 16 bytes');
    const s = subtle();
    if (!keyPromise) keyPromise = s.importKey('raw', KEY, { name: 'AES-CBC' }, false, ['encrypt']);
    const k = await keyPromise;
    const out = await s.encrypt({ name: 'AES-CBC', iv: new Uint8Array(16) }, k, block);
    return new Uint8Array(out).slice(0, 16);
  }

  function detectType(fw) {
    if (!fw) return 'TYPE2';
    const clean = String(fw).replace(/\0/g, '').trim();
    for (const p in FW_OVERRIDE) if (clean.startsWith(p)) return FW_OVERRIDE[p];
    const a = clean.indexOf('R'); const b = a < 0 ? -1 : clean.indexOf('R', a + 1);
    const model = b < 0 ? null : clean.slice(b);
    return model && TYPE1_MODELS.includes(model) ? 'TYPE1' : 'TYPE2';
  }
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(Number(v) || 0)));
  const pkt = (arr) => { const b = new Uint8Array(16); b.set(arr); return b; };

  const Cmd = {
    power(on, type) {
      if (type === 'TYPE1') return [{ t: 'cmd', b: on ? pkt([0x06,0x4C,0x45,0x44,0x4F,0x4E]) : pkt([0x06,0x4C,0x45,0x44,0x4F,0x46,0x46]) }];
      return [{ t: 'cmd', b: pkt([0x05,0x54,0x55,0x52,0x4E, on ? 1 : 0]) }];
    },
    // r,g,b 0-255, bri 0-100. Device takes 5-bit colour (the official app limits it, to protect the regulator).
    color(r, g2, b, bri, type) {
      const s = (v) => (clamp(v, 0, 255) * clamp(bri, 0, 100) / 100 | 0) >> 3;
      const R = s(r), G = s(g2), B = s(b);
      if (type === 'TYPE1') return [{ t: 'cmd', b: pkt([0x07,0x43,0x4F,0x4C,0x4F, G, R, B]) }];
      return [{ t: 'cmd', b: pkt([0x0F,0x53,0x47,0x4C,0x53,0x00,0x00,0x64,0x50, R,G,B, R,G,B, 0x32]) }];
    },
    // Built-in multi-colour effect. TYPE2: MULT command + up to 7 palette colours on WRITE_DATA.
    effect(id, opts, type) {
      const eid = clamp(id, 0, MAX_EFFECT);
      const speed = clamp(opts.speed, 1, 100), bri = clamp(opts.brightness, 1, 100);
      if (type === 'TYPE1') {
        const steps = [{ t: 'cmd', b: pkt([0x06,0x4C,0x49,0x47,0x48,0x54,0x0C]) }];
        const p = [[0x0E,0x45,0x46,0x46,eid,0x07,0x03,0xFF,0x00,0x00,0xFF,0x80,0x00,0xFF,0xFF,0x00],
                   [0x0E,0x45,0x46,0x46,eid,0x07,0x13,0x00,0xFF,0x00,0x00,0xFF,0xFF,0x00,0x00,0xFF],
                   [0x0E,0x45,0x46,0x46,eid,0x07,0x21,0x80,0x00,0xFF,0x00,0x00,0x00,0x00,0x00,0x00]];
        p.forEach(x => steps.push({ t: 'cmd', b: pkt(x) }));
        return steps;
      }
      const cols = (opts.palette && opts.palette.length ? opts.palette : [[255,0,0],[0,255,0]]).slice(0, 7);
      const mult = pkt([0x0A,0x4D,0x55,0x4C,0x54, eid, opts.reverse ? 1 : 0, 0x64, speed, cols.length, bri]);
      const data = new Uint8Array(2 + cols.length * 3);
      data[0] = cols.length * 3; data[1] = 0;
      cols.forEach((c, i) => { for (let k = 0; k < 3; k++) data[2 + i*3 + k] = (clamp(c[k],0,255) * bri / 100) | 0; });
      return [{ t: 'cmd', b: mult }, { t: 'data', b: data }];
    },
    // Per-light paint of the whole string (8none1 idealled_controller.py bulk_paint + att_protocol.md "Collections";
    // same framing as mriamys/ideal-led bulkPaint): DOOT(n) -> n data packets on WRITE_DATA -> DOOTCP -> DTARTCY.
    // list = one [r,g,b] per light, in order. Adjacent identical lights are run-length packed. Mode 2 = solid.
    pixels(list, bri, gentle) {
      const sc = (v) => { const x = (clamp(v, 0, 255) * clamp(bri, 0, 100) / 100) | 0; return gentle ? x >> 3 : x; };
      const runs = [];
      list.forEach((c) => {
        const r = sc(c[0]), g = sc(c[1]), b = sc(c[2]); const p = runs[runs.length - 1];
        if (p && p.r === r && p.g === g && p.b === b && p.n < 250) p.n++; else runs.push({ n: 1, r, g, b });
      });
      const chunks = []; for (let i = 0; i < runs.length; i += 10) chunks.push(runs.slice(i, i + 10)); // 10 runs = 72 bytes per write
      const steps = [{ t: 'cmd', b: pkt([0x04,0x44,0x4F,0x4F,0x54, chunks.length]) }];
      chunks.forEach((ch, seq) => {
        const d = new Uint8Array(2 + ch.length * 7); d[0] = d.length - 1; d[1] = seq;
        ch.forEach((r, j) => d.set([0x00, r.n, r.r, r.g, r.b, 0x02, 0x64], 2 + j * 7)); // 02 = solid, 0x64 = speed
        steps.push({ t: 'data', b: d });
      });
      steps.push({ t: 'cmd', b: pkt([0x06,0x44,0x4F,0x4F,0x54,0x43,0x50]) });
      steps.push({ t: 'cmd', b: pkt([0x08,0x44,0x54,0x41,0x52,0x54,0x43,0x59,0x01]) });
      return steps;
    },
    syncTime(d) {
      d = d || new Date();
      return [{ t: 'cmd', b: pkt([0x15,0x54,0x49,0x4D,0x45, d.getDay() || 7, d.getHours(), d.getMinutes(), d.getSeconds(), 0xA5,0x5A,0xA5,0x01,0x02,0x06,0x09]) }];
    }
  };
  g.IdealProtocol = { KEY, UUIDS, encryptBlock, detectType, Cmd, MAX_EFFECT };
})(typeof window !== 'undefined' ? window : globalThis);
