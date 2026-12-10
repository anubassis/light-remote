/* Hello Fairy Bluetooth lights (BLE name "Hello Fairy-XXXX").
 * Protocol sources (public, no vendor code copied):
 *   - nzrutman/hello_fairy_ble  PROTOCOL_STRING.md, custom_components/hello_fairy_ble/{const,api}.py
 *   - Home Assistant Community thread "Control Hello Fairy BLE string lights with esphome" (first decoding of the packets)
 *   - r/homeassistant "Reverse Engineering Hello Fairy / BLE lights" (power on/off packets)
 * Packets are: AA, command, payload length, payload..., checksum (sum of all earlier bytes, modulo 256). Multibyte fields big-endian.
 * No encryption is documented. The command characteristic is written without response, like the Home Assistant integration does.
 */
(function (g) {
  'use strict';
  const UUIDS = {
    SERVICE: '49535343-fe7d-4ae5-8fa9-9fafd205e455',
    CMD: '49535343-8841-43f4-a8d4-ecbe34729bb3',
    NOTIFY: '49535343-1e4d-4bd9-ba61-23c647249616',
    // Seen in the advertisement of one string (ESPHome log comment); other lights advertise a different 49535343-...-9fafd205e455 id.
    ADV: '49535343-1111-0032-40fd-9fafd205e455'
  };
  const NAME_PREFIX = 'Hello Fairy';   // adverts look like "Hello Fairy-40XXXXX"
  const COMPANY_ID = 0x0504;           // manufacturer data id seen on the adverts (PHYPLUS Inc.)
  const MAX_PRESET = 130;
  // Named presets from the Home Assistant integration (EFFECT_PRESETS). Other numbers 1-130 exist; what they look like depends on the model.
  const PRESETS = [
    ['Blue White Dissolve', 41], ['Blue Sparkle', 56], ['White Sparkle', 57], ['Blue with Pink Sparkle', 8],
    ['Fireworks', 17], ['Xmas', 18], ['Candy Cane', 50], ['Halloween', 20], ['Red Gold', 40],
    ['July 4th', 39], ['Valentine', 46], ['St. Patrick', 47], ['May Day', 48], ['Snow Day', 54]
  ];
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const isFairyName = (n) => !!n && n.indexOf(NAME_PREFIX) === 0;
  const hex = (u) => Array.from(u, (b) => b.toString(16).padStart(2, '0')).join('');

  function pkt(cmd, payload) {
    const a = [0xAA, cmd, payload.length].concat(payload);
    let s = 0; for (const b of a) s = (s + b) & 0xFF;
    a.push(s); return Uint8Array.from(a);
  }
  const Cmd = {
    power: (on) => pkt(0x02, [on ? 1 : 0]),
    // h 0-359 degrees, s and v 0-1000
    hsv(h, s, v) {
      h = clamp(Math.round(h), 0, 359); s = clamp(Math.round(s), 0, 1000); v = clamp(Math.round(v), 0, 1000);
      return pkt(0x03, [0x01, h >> 8, h & 255, s >> 8, s & 255, v >> 8, v & 255]);
    },
    // preset 1-130, bri 0-100 percent
    preset(n, bri) {
      n = clamp(Math.round(n), 1, MAX_PRESET); const v = clamp(Math.round(bri * 10), 0, 1000);
      return pkt(0x03, [0x02, n, v >> 8, v & 255]);
    },
    speed: (s) => pkt(0x0C, [clamp(Math.round(s), 0, 100)]),
    status: () => pkt(0x01, [])
  };
  function rgb2hsv(r, gg, b) {
    r /= 255; gg /= 255; b /= 255;
    const mx = Math.max(r, gg, b), mn = Math.min(r, gg, b), d = mx - mn; let h = 0;
    if (d) { if (mx === r) h = ((gg - b) / d) % 6; else if (mx === gg) h = (b - r) / d + 2; else h = (r - gg) / d + 4; h *= 60; if (h < 0) h += 360; }
    return { h: Math.min(359, Math.round(h)), s: mx ? d / mx : 0, v: mx };
  }

  class FairyDevice {
    constructor(opt) {
      this.opt = opt || {};
      this.device = null; this.server = null; this.cmd = null; this.notify = null;
      this.connected = false; this.connecting = false; this.want = false; this.retry = 0; this.retryT = null;
      this.on = null;                 // null = unknown (the lights keep their last state when we connect)
      this.mode = null; this.preset = null; this.name = '';
      this.q = []; this.pumping = false; this.waiters = []; this.last = null;
      this.logLines = [];
    }
    log(msg) {
      const t = new Date().toTimeString().slice(0, 8);
      this.logLines.push(t + '  ' + msg); if (this.logLines.length > 300) this.logLines.shift();
      this.opt.onLog && this.opt.onLog(this.logLines);
    }
    async connect(dev) {
      this.device = dev; this.connecting = true; this.name = dev.name || '';
      this.opt.onStatus && this.opt.onStatus();
      this.log('Connecting to "' + (dev.name || '(no name)') + '" id ' + dev.id);
      try {
        const server = await dev.gatt.connect(); this.server = server;
        let svcs = [];
        try { svcs = [await server.getPrimaryService(UUIDS.SERVICE)]; this.log('Found the Hello Fairy service ' + UUIDS.SERVICE); }
        catch (e) { this.log('Hello Fairy service not found (' + (e && e.name) + '); listing every service the lights expose'); try { svcs = await server.getPrimaryServices(); } catch (e2) { this.log('Could not list services: ' + (e2 && e2.message)); } }
        let cmd = null, notify = null;
        for (const s of svcs) {
          let chars = []; try { chars = await s.getCharacteristics(); } catch {}
          this.log('Service ' + s.uuid + ': ' + (chars.map((c) => c.uuid + ' [' + Object.keys(c.properties).filter((k) => c.properties[k]).join(',') + ']').join('; ') || 'no characteristics'));
          for (const c of chars) { if (c.uuid === UUIDS.CMD) cmd = c; if (c.uuid === UUIDS.NOTIFY) notify = c; }
        }
        if (!cmd) throw new Error('These do not look like Hello Fairy lights (command characteristic ' + UUIDS.CMD.slice(0, 8) + ' not found).');
        this.cmd = cmd; this.notify = notify;
        if (notify) {
          try { notify.addEventListener('characteristicvaluechanged', (e) => this.onNotify(new Uint8Array(e.target.value.buffer))); await notify.startNotifications(); this.log('Listening for status notifications'); }
          catch (e) { this.log('Could not subscribe to notifications: ' + (e && e.message)); }
        }
        this.connected = true; this.connecting = false; this.retry = 0; this.on = null;
        this.opt.onStatus && this.opt.onStatus();
        this.write(Cmd.status(), false); // ask for the current state; the reply only updates what we show
      } catch (e) {
        this.connecting = false; this.connected = false; this.log('Connect failed: ' + (e && e.message || e));
        this.opt.onStatus && this.opt.onStatus(); throw e;
      }
    }
    disconnected() { this.connected = false; this.connecting = false; this.cmd = this.notify = null; this.on = null; this.q.length = 0; this.log('Disconnected'); this.opt.onStatus && this.opt.onStatus(); }
    onNotify(u) {
      if (u.length === 4 && u[0] === 0xAA) { this.acks = (this.acks || 0) + 1; return; } // plain acknowledgements, not worth logging
      this.log('Notify ' + hex(u));
      // status report: AA 01 ... offset 6 = power (00/01), offset 7 = mode (01 color, 02 preset)
      if (u.length >= 12 && u[0] === 0xAA && u[1] === 0x01) {
        this.on = u[6] === 1; this.mode = u[7] === 1 ? 'color' : u[7] === 2 ? 'preset' : null;
        if (this.mode === 'preset') this.preset = u[8];
        this.opt.onInfo && this.opt.onInfo({ power: this.on, mode: this.mode, preset: this.preset });
      }
    }
    /* one GATT write at a time; streaming color writes collapse so the newest wins */
    write(bytes, key) {
      if (!this.connected) return false;
      if (key) for (let i = this.q.length - 1; i >= 0; i--) if (this.q[i].key === key) this.q.splice(i, 1);
      this.q.push({ bytes, key }); this.pump(); return true;
    }
    async pump() {
      if (this.pumping) return; this.pumping = true;
      while (this.q.length && this.connected) {
        const j = this.q.shift();
        try {
          const c = this.cmd; if (!c) break;
          if (c.writeValueWithoutResponse) { try { await c.writeValueWithoutResponse(j.bytes); } catch { await c.writeValueWithResponse(j.bytes); } }
          else await c.writeValue(j.bytes);
          if (this.opt.trace) this.log('Wrote ' + hex(j.bytes));
        } catch (e) { this.log('Write failed: ' + (e && e.message)); }
        await new Promise((r) => setTimeout(r, 45)); // the lights are happier with a short gap between commands
      }
      this.q.length = 0; this.pumping = false; this.waiters.splice(0).forEach((r) => r());
    }
    idle() { return (!this.pumping && !this.q.length) ? Promise.resolve() : new Promise((r) => this.waiters.push(r)); }
    power(on) { this.on = !!on; if (!on) { this.mode = null; } this.log((on ? 'Power on' : 'Power off')); return this.write(Cmd.power(on), false); }
    // rgb 0-255 each, bri 0-100 (percent). A dark rgb dims the light further.
    color(rgb, bri, stream) {
      if (!this.connected) return false;
      const h = rgb2hsv(rgb[0], rgb[1], rgb[2]);
      if (this.on !== true) { this.on = true; this.write(Cmd.power(true), false); }
      this.mode = 'color'; this.preset = null;
      return this.write(Cmd.hsv(h.h, h.s * 1000, h.v * (bri == null ? 100 : bri) * 10), stream ? 'color' : null);
    }
    setPreset(n, bri) {
      if (!this.connected) return false;
      if (this.on !== true) { this.on = true; this.write(Cmd.power(true), false); }
      this.mode = 'preset'; this.preset = clamp(n, 1, MAX_PRESET);
      this.log('Preset ' + this.preset);
      return this.write(Cmd.preset(this.preset, bri), false);
    }
    setSpeed(s) { return this.write(Cmd.speed(s), 'speed'); }
  }

  g.FairyProtocol = { UUIDS, NAME_PREFIX, COMPANY_ID, MAX_PRESET, PRESETS, Cmd, pkt, rgb2hsv, isFairyName, FairyDevice, hex };
})(typeof window !== 'undefined' ? window : globalThis);
