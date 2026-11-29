/*
 * SmartDawn curtain lights (BLE name "DN....", Hangzhou Daniao Technology "SmartDawn" app).
 * Protocol taken from the official Android app v1.2.4 (com.daniaokeji.smartdawn), decompiled:
 *   com/daniaokeji/libs/bluetooth/BleUtils5.java  (UUIDs, packet framing, keepalive)
 *   assets/HTML/assets/index-*.js                 (DDP header, command numbers, per-pixel "restore" upload, scroll text)
 *   assets/HTML/p2p.proto                         (protobuf message layouts)
 * Notes in ref/smartdawn/NOTES.md.
 */
(function (g) {
  'use strict';
  const UUIDS = {
    SERVICE:    '00000074-1972-1925-3022-077119514e44',
    DDP_NOTIFY: '01010074-1972-1925-3022-077119514e44',
    DDP_WRITE:  '01020074-1972-1925-3022-077119514e44',
    BIN_NOTIFY: '02010074-1972-1925-3022-077119514e44',
    BIN_WRITE:  '02020074-1972-1925-3022-077119514e44'
  };
  const NAME_PREFIX = 'DN';
  const isCurtainName = (n) => !!n && /^DN/i.test(n.trim()) && n.trim().length >= 6 && n.trim().length <= 8;
  const MT = {
    SHAKE_HANDS: 205, AUTH_LOGIN: 2101, DEVICE_INFO: 2103, POWER_STATUS: 2105,
    UI_START_SYNC: 2410, UI_END_SYNC: 2411, SET_BRIGHTNESS: 2509, POWER_ON: 2514, POWER_OFF: 2515,
    SET_PLAY_SPEED: 2523, PLAY_NEXT: 2604, PLAY_PREV: 2605, PLAY_EFFECT: 2606, SET_COLOR_EXT: 2628,
    DOODLE_START: 2701, SCROLL_TEXT3: 2718, EFFECT_LIST: 2904, KEEPALIVE: 215
  };
  const BIN = { DOODLE: 1, ERASE: 2, RESTORE: 4 };

  /* ---------- tiny protobuf (proto3) ---------- */
  function varint(out, v) {
    v = Number(v) || 0;
    if (v < 0) { // int32 negative: 10-byte two's complement
      let lo = v >>> 0, hi = 0xFFFFFFFF;
      for (let i = 0; i < 9; i++) { out.push((lo & 0x7f) | 0x80); lo = (lo >>> 7) | ((hi & 0x7f) << 25); hi >>>= 7; }
      out.push(1); return;
    }
    while (v > 0x7f) { out.push((v & 0x7f) | 0x80); v = Math.floor(v / 128); }
    out.push(v);
  }
  // fields: [fieldNo, kind, value] kind: 'v' varint, 's' string, 'b' bytes, 'p' packed varints
  function pbEncode(fields) {
    const out = [];
    for (const [no, kind, val] of fields) {
      if (val === undefined || val === null) continue;
      if (kind === 'v') { varint(out, no << 3); varint(out, val); }
      else if (kind === 's' || kind === 'b') {
        const b = kind === 's' ? new TextEncoder().encode(val) : val;
        varint(out, (no << 3) | 2); varint(out, b.length); for (const x of b) out.push(x);
      } else if (kind === 'p') {
        if (!val.length) continue;
        const tmp = []; val.forEach(x => varint(tmp, x));
        varint(out, (no << 3) | 2); varint(out, tmp.length); out.push(...tmp);
      }
    }
    return new Uint8Array(out);
  }
  function pbDecode(b) {
    const f = {}; let i = 0;
    const rv = () => { let r = 0, m = 1, x; do { x = b[i++]; r += (x & 0x7f) * m; m *= 128; } while (x & 0x80 && i < b.length); return r; };
    while (i < b.length) {
      const key = rv(), no = Math.floor(key / 8), wt = key & 7; let v;
      if (wt === 0) v = rv();
      else if (wt === 2) { const n = rv(); v = b.subarray(i, i + n); i += n; }
      else if (wt === 5) { v = b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24); i += 4; }
      else if (wt === 1) { i += 8; continue; }
      else break;
      (f[no] = f[no] || []).push(v);
    }
    return f;
  }
  const num = (f, n) => (f[n] ? f[n][f[n].length - 1] : 0);
  const str = (f, n) => (f[n] ? new TextDecoder().decode(f[n][f[n].length - 1]) : '');
  const int32 = (v) => (v > 0x7fffffff ? v - 0x100000000 : v);

  const Msg = {
    simple: (o) => pbEncode([[1, 'v', o.i1], [2, 'v', o.i2], [3, 's', o.s1], [4, 's', o.s2], [5, 'v', o.i3], [6, 'v', o.i4]]),
    colorExt: (o) => pbEncode([[1, 'v', o.mode], [2, 'p', o.colors], [3, 'v', o.twinkle || 0], [5, 'v', o.brightness == null ? 1 : o.brightness], [6, 'v', o.duration || 0]]),
    scrollText3: (o) => pbEncode([[1, 's', o.text], [2, 'v', o.width], [3, 'v', o.height], [4, 'v', o.duration], [5, 'v', o.speed], [6, 'v', o.direction],
      [7, 'p', o.color], [8, 'p', o.bgcolor], [9, 'b', o.bitmap], [10, 'v', o.fgmode || 0], [11, 'v', o.bgmode || 0], [12, 'v', 0], [13, 'v', 0], [14, 'v', 0], [15, 'v', 0], [16, 'v', 0], [18, 'v', 0]])
  };
  const rgbInt = (c) => ((Math.round(c[0]) & 255) << 16) | ((Math.round(c[1]) & 255) << 8) | (Math.round(c[2]) & 255);

  /* ---------- framing ---------- */
  function header(sn, mt) { // 20-byte "ext" DDP header, as the app builds it (from=4, len/cid/csum = 0)
    const h = new Uint8Array(20);
    h[0] = 0xF0; h[1] = 4; h[2] = (sn >> 8) & 255; h[3] = sn & 255; h[6] = (mt >> 8) & 255; h[7] = mt & 255;
    return h;
  }
  function packet(sn, mt, body) {
    const h = header(sn, mt); if (!body || !body.length) return h;
    const p = new Uint8Array(20 + body.length); p.set(h); p.set(body, 20); return p;
  }
  function decodeHeader(b) {
    if (!b || b.length < 20 || b[0] < 240) return null;
    return { flag: b[0], from: b[1], sn: (b[2] << 8) | b[3], mt: (b[6] << 8) | b[7], osn: (b[12] << 8) | b[13], rcode: b[14] };
  }
  // Split one message into BLE writes: [msgSeq, total, remaining, type] + up to `chunk` bytes.
  function fragment(data, msn, chunk, type) {
    const n = Math.max(1, Math.ceil(data.length / chunk));
    if (n > 255) throw new Error('message too large');
    const out = [];
    for (let i = 0; i < n; i++) {
      const part = data.subarray(i * chunk, Math.min(data.length, (i + 1) * chunk));
      const w = new Uint8Array(4 + part.length);
      w[0] = msn & 255; w[1] = n; w[2] = n - i - 1; w[3] = type || 0; w.set(part, 4); out.push(w);
    }
    return out;
  }
  class Reassembler { // mirrors BlePackage/addSubPackage in the app
    constructor() { this.msn = -1; this.parts = null; }
    add(b) {
      if (!b || b.length < 5) return null;
      const msn = b[0], total = b[1], rem = b[2];
      if (msn !== this.msn || !this.parts || this.parts.length !== total) { this.msn = msn; this.parts = new Array(total); }
      const idx = total - rem - 1; if (idx < 0 || idx >= total) return null;
      this.parts[idx] = b.subarray(4);
      if (rem !== 0) return null;
      const len = this.parts.reduce((a, p) => a + (p ? p.length : 0), 0), out = new Uint8Array(len); let o = 0;
      for (const p of this.parts) if (p) { out.set(p, o); o += p.length; }
      this.parts = null; this.msn = -1;
      return out;
    }
  }

  /* ---------- per-pixel frame ("restore" upload, same as the app's doodle restore) ---------- */
  // pixels: array of [r,g,b], row-major, length w*h. Returns BIN payloads (send each with type 4).
  function quantize(pixels) {
    const key = (c) => (c[0] << 16) | (c[1] << 8) | c[2];
    let px = pixels.map(c => [c[0] | 0, c[1] | 0, c[2] | 0].map(v => Math.max(0, Math.min(255, v))));
    const count = (arr) => { const m = new Map(); arr.forEach(c => { const k = key(c); m.set(k, (m.get(k) || 0) + 1); }); return m; };
    let m = count(px);
    if (m.size > 16) { px = px.map(c => c.map(v => Math.min(255, Math.round(v / 64) * 64))); m = count(px); }
    if (m.size > 16) {
      const top = [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 16).map(([k]) => [k >> 16 & 255, k >> 8 & 255, k & 255]);
      const near = new Map();
      px = px.map(c => { const k = key(c); if (!near.has(k)) { let best = top[0], bd = 1e9; for (const t of top) { const d = (t[0] - c[0]) ** 2 + (t[1] - c[1]) ** 2 + (t[2] - c[2]) ** 2; if (d < bd) { bd = d; best = t; } } near.set(k, best); } return near.get(k); });
    }
    return px;
  }
  function encodeFrame(pixels, w, h) {
    const px = quantize(pixels), key = (c) => (c[0] << 16) | (c[1] << 8) | c[2];
    const pal = [], idx = new Map();
    for (const c of px) { const k = key(c); if (!idx.has(k)) { idx.set(k, pal.length); pal.push(c); } }
    const head = [0, 0, pal.length]; pal.forEach(c => head.push(c[0], c[1], c[2]));
    const chunks = []; let run = [], sx = 0, sy = 0, lx = 0, ly = 0, cur = -1, cnt = 0;
    const emit = (i, n) => {
      if (n >= 127 && n % 127 === 0) { emit(i, n - 1); emit(i, 1); return; } // avoid an ambiguous run length
      if (n < 16) { run.push((i << 4) | n); return; }
      run.push(i << 4);
      while (n > 0) { if (n >= 127) { run.push(255); n -= 127; } else { run.push(n); break; } }
    };
    const flush = () => { const c = new Uint8Array(head.length + run.length); c.set(head); c[0] = sx; c[1] = sy; c.set(run, head.length); chunks.push(c); };
    for (let x = 0; x < w; x++) for (let y = 0; y < h; y++) {
      if (head.length + run.length >= 200) { flush(); run = []; sx = lx; sy = ly; }
      const i = idx.get(key(px[y * w + x]));
      if (cur === -1) { cur = i; cnt = 1; continue; }
      if (i !== cur) { lx = x; ly = y; emit(cur, cnt); cur = i; cnt = 1; } else cnt++;
    }
    emit(cur, cnt); flush();
    return chunks;
  }
  // 1-bit text bitmap, column-major, MSB = top row (as the app's ScrollTextUpdate3)
  function packBitmap(on, w, h) {
    const per = Math.ceil(h / 8), out = new Uint8Array(per * w);
    for (let x = 0; x < w; x++) for (let y = 0; y < h; y++) if (on[y * w + x]) out[x * per + (y >> 3)] |= 128 >> (y & 7);
    return out;
  }
  function parseDeviceInfo(body) {
    const f = pbDecode(body);
    const width = num(f, 39) || num(f, 8), height = num(f, 40) || num(f, 9);
    return { width, height, power: num(f, 7), brightness: num(f, 26), name: str(f, 12), devid: str(f, 29), fv: str(f, 4),
      security: num(f, 13), login: num(f, 14), colorOrder: num(f, 35), leds: num(f, 41) || num(f, 36) || width * height, duration: num(f, 20) };
  }
  function parseEffectList(body) {
    const f = pbDecode(body);
    return (f[1] || []).map(b => { const e = pbDecode(b); return { id: num(e, 1), type: num(e, 2), slot: num(e, 3), cid: num(e, 4), title: str(e, 6) }; });
  }

  /* ---------- device driver (Web Bluetooth) ---------- */
  class CurtainDevice {
    constructor(hooks = {}) {
      this.h = hooks; this.device = null; this.connected = false; this.connecting = false;
      this.info = null; this.effects = []; this.sn = 1; this.msn = 0; this.chunk = 180;
      this.q = []; this.pumping = false; this.waiters = []; this.mode = null; this.last = null;
      this.rx = { ddp: new Reassembler(), bin: new Reassembler() }; this.listeners = []; this.lastWrite = 0; this.ka = null;
    }
    on(mt, fn) { this.listeners.push({ mt, fn }); }
    waitFor(mt, ms) {
      return new Promise((res) => {
        const l = { mt, fn: (o) => { clearTimeout(t); this.listeners.splice(this.listeners.indexOf(l), 1); res(o); } };
        const t = setTimeout(() => { const i = this.listeners.indexOf(l); if (i >= 0) this.listeners.splice(i, 1); res(null); }, ms);
        this.listeners.push(l);
      });
    }
    onDdp(bytes) {
      const full = this.rx.ddp.add(bytes); if (!full) return;
      const hd = decodeHeader(full); if (!hd || hd.mt === MT.KEEPALIVE) return;
      const body = full.subarray(20);
      let obj = body;
      if (hd.mt === MT.DEVICE_INFO) { obj = parseDeviceInfo(body); this.info = obj; this.h.onInfo && this.h.onInfo(obj); }
      else if (hd.mt === MT.EFFECT_LIST) { obj = parseEffectList(body); obj.forEach(e => { if (!this.effects.find(x => x.cid === e.cid && x.slot === e.slot)) this.effects.push(e); }); this.h.onEffects && this.h.onEffects(this.effects); }
      else if (hd.mt === MT.POWER_STATUS) { const f = pbDecode(body); obj = { on: num(f, 1) !== 0 }; this.h.onPower && this.h.onPower(obj.on); }
      [...this.listeners].forEach(l => l.mt === hd.mt && l.fn(obj, hd));
    }
    async connect(dev) {
      this.device = dev; this.connecting = true; this.h.onStatus && this.h.onStatus();
      try {
        const server = await dev.gatt.connect();
        const svc = await server.getPrimaryService(UUIDS.SERVICE);
        this.ddpW = await svc.getCharacteristic(UUIDS.DDP_WRITE);
        this.binW = await svc.getCharacteristic(UUIDS.BIN_WRITE);
        const ddpN = await svc.getCharacteristic(UUIDS.DDP_NOTIFY), binN = await svc.getCharacteristic(UUIDS.BIN_NOTIFY);
        ddpN.addEventListener('characteristicvaluechanged', (e) => this.onDdp(new Uint8Array(e.target.value.buffer.slice(e.target.value.byteOffset, e.target.value.byteOffset + e.target.value.byteLength))));
        await ddpN.startNotifications();
        try { binN.addEventListener('characteristicvaluechanged', () => {}); await binN.startNotifications(); } catch {}
        this.connected = true; this.mode = null; this.chunk = 180; this.rx.ddp = new Reassembler();
        let info = null;
        for (let i = 0; i < 4 && !info && this.connected; i++) { const w = this.waitFor(MT.DEVICE_INFO, 1200); this.msg(MT.SHAKE_HANDS); info = await w; }
        if (info && info.security && !info.login && this.h.askPassword) {
          const pwd = await this.h.askPassword();
          if (pwd) { const w = this.waitFor(MT.DEVICE_INFO, 1500); this.msg(MT.AUTH_LOGIN, Msg.simple({ s1: pwd })); this.msg(MT.DEVICE_INFO); await w; }
        }
        this.effects = []; this.msg(MT.EFFECT_LIST);
        clearInterval(this.ka);
        this.ka = setInterval(() => { if (this.connected && !this.pumping && Date.now() - this.lastWrite > 5000) this.rawBin(new Uint8Array(4)); }, 1000);
        this.connecting = false; this.h.onStatus && this.h.onStatus();
        return true;
      } catch (e) {
        this.connected = false; this.connecting = false; this.h.onStatus && this.h.onStatus(); throw e;
      }
    }
    disconnected() { this.connected = false; this.q.length = 0; clearInterval(this.ka); this.mode = null; this.h.onStatus && this.h.onStatus(); }
    get gridReady() { return !!(this.info && this.info.width > 1 && this.info.height > 1); }
    /* queue */
    enqueue(job) {
      if (!this.connected) return false;
      if (job.tag) for (let i = this.q.length - 1; i >= 0; i--) if (this.q[i].tag === job.tag) this.q.splice(i, 1);
      this.q.push(job); this.pump(); return true;
    }
    idle() { return (!this.pumping && !this.q.length) ? Promise.resolve() : new Promise(r => this.waiters.push(r)); }
    async write(ch, b, noResp) {
      this.lastWrite = Date.now();
      if (noResp && ch.properties && ch.properties.writeWithoutResponse && ch.writeValueWithoutResponse) return ch.writeValueWithoutResponse(b);
      if (ch.writeValueWithResponse) return ch.writeValueWithResponse(b);
      return ch.writeValue(b);
    }
    async rawBin(b) { try { await this.write(this.binW, b, true); } catch {} }
    async sendOne(m) {
      const ch = m.bin ? this.binW : this.ddpW;
      for (let attempt = 0; attempt < 2; attempt++) {
        const parts = fragment(m.data, (this.msn = (this.msn + 1) & 255), this.chunk, m.bin ? m.type : 0);
        try { for (const p of parts) await this.write(ch, p, !!m.bin); return; }
        catch (e) { if (this.chunk > 16) { this.chunk = 16; continue; } throw e; } // big writes refused: fall back to 20-byte writes
      }
    }
    async pump() {
      if (this.pumping) return; this.pumping = true;
      while (this.q.length && this.connected) {
        const job = this.q.shift();
        try { for (const m of job.msgs) await this.sendOne(m); } catch (e) { console.warn('curtain write failed', e); }
      }
      this.q.length = 0; this.pumping = false; this.waiters.splice(0).forEach(r => r());
    }
    pkt(mt, body) { const s = this.sn; this.sn = (this.sn % 65000) + 1; return { data: packet(s, mt, body) }; }
    msg(mt, body, tag) { return this.enqueue({ msgs: [this.pkt(mt, body)], tag }); }
    /* high-level */
    power(on) { return this.msg(on ? MT.POWER_ON : MT.POWER_OFF, null, 'power'); }
    brightness(pct) { return this.msg(MT.SET_BRIGHTNESS, Msg.simple({ i1: Math.max(1, Math.min(255, Math.round(pct * 255 / 100))) }), 'bri'); }
    speed(v) { return this.msg(MT.SET_PLAY_SPEED, Msg.simple({ i1: Math.max(1, Math.min(100, Math.round(v))) }), 'speed'); }
    enter(mode, msgs) {
      const pre = [];
      if (mode === 'color' || mode === 'doodle' || mode === 'text') { if (this.mode !== mode) pre.push(this.pkt(MT.UI_END_SYNC)); }
      if (mode === 'doodle' && this.mode !== 'doodle') pre.push(this.pkt(MT.DOODLE_START, Msg.simple({ i1: 1, i2: 1 })));
      if (mode === 'scene' && (this.mode === 'color' || this.mode === 'doodle' || this.mode === 'text')) pre.push(this.pkt(MT.UI_START_SYNC));
      this.mode = mode; return pre.concat(msgs);
    }
    // solid color (mode 1 = steady color, exactly as the app's color picker)
    color(rgb, stream = true) {
      this.last = () => this.color(rgb, false);
      return this.enqueue({ msgs: this.enter('color', [this.pkt(MT.SET_COLOR_EXT, Msg.colorExt({ mode: 1, colors: [rgbInt(rgb)], duration: 0 }))]), tag: stream ? 'look' : null });
    }
    // on-device color cycling. mode 3 = "multi-color jump", 4 = smooth fade (from the firmware's p2p.proto comments)
    colors(list, ms, mode = 3) {
      this.last = () => this.colors(list, ms, mode);
      return this.enqueue({ msgs: this.enter('color', [this.pkt(MT.SET_COLOR_EXT, Msg.colorExt({ mode, colors: list.slice(0, 16).map(rgbInt), duration: Math.max(50, Math.round(ms)) }))]), tag: 'look' });
    }
    scene(e) {
      this.last = () => this.scene(e);
      return this.enqueue({ msgs: this.enter('scene', [this.pkt(MT.PLAY_EFFECT, Msg.simple({ i1: e.cid, i2: e.slot }))]), tag: 'look' });
    }
    next(back) { this.last = null; return this.enqueue({ msgs: this.enter('scene', [this.pkt(back ? MT.PLAY_PREV : MT.PLAY_NEXT)]), tag: 'look' }); }
    // full grid picture, pixels row-major [r,g,b]
    frame(pixels) {
      if (!this.gridReady) return false;
      const { width: w, height: h } = this.info;
      const msgs = encodeFrame(pixels, w, h).map(c => ({ bin: true, type: BIN.RESTORE, data: c }));
      return this.enqueue({ msgs: this.enter('doodle', msgs), tag: 'look' });
    }
    text(o) { // o: {text, width, height, bitmap, colors, bg, speed 1..3, seconds}
      this.last = () => this.text(o);
      const body = Msg.scrollText3({ text: o.text, width: o.width, height: o.height, duration: o.seconds || 3600, speed: o.speed || 2, direction: 1,
        color: (o.colors || [[255, 255, 255]]).map(rgbInt), bgcolor: [rgbInt(o.bg || [0, 0, 0])], bitmap: o.bitmap, fgmode: 0, bgmode: 0 });
      return this.enqueue({ msgs: this.enter('text', [this.pkt(MT.SCROLL_TEXT3, body)]), tag: 'look' });
    }
    replay() { if (this.last) this.last(); }
  }

  g.CurtainProtocol = { UUIDS, NAME_PREFIX, MT, BIN, isCurtainName, pbEncode, pbDecode, Msg, header, packet, decodeHeader, fragment, Reassembler,
    encodeFrame, quantize, packBitmap, parseDeviceInfo, parseEffectList, rgbInt, int32, CurtainDevice };
})(typeof window !== 'undefined' ? window : globalThis);
